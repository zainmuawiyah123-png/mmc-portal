'use strict';

const { getDB, uid } = require('../db');
const { isOfficialMompUrl, parseMompTenderDocuments } = require('./egypt-momp-documents');
const { isAllowedPublicDocumentUrl } = require('./public-tender-documents');

const SOURCE_KEY = 'egypt-momp';

function normalizeMompRows(rows) {
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new Error('MOMP returned no verified tender rows; no records changed.');
  }
  const seen = new Set();
  return rows.map(row => {
    if (!row || row.country !== 'EG') throw new Error('MOMP row must explicitly declare country=EG.');
    const externalId = String(row.externalId || row.tenderNumber || '').trim();
    const title = String(row.title || '').trim();
    if (!externalId || !title) throw new Error('MOMP row is missing its stable tender ID or title.');
    if (seen.has(externalId)) return null;
    seen.add(externalId);
    if (!isOfficialMompUrl(row.sourceUrl)) throw new Error('MOMP row contains a non-official source URL.');
    const docs = Array.isArray(row.documents) ? row.documents : [];
    for (const doc of docs) {
      if (!doc || !isAllowedPublicDocumentUrl(SOURCE_KEY, doc.url)) {
        throw new Error('MOMP row contains a document URL outside the official ministry domain.');
      }
    }
    return {
      externalId,
      title: title.slice(0, 300),
      authority: String(row.authority || 'وزارة الإنتاج الحربي المصرية').trim().slice(0, 240),
      sector: String(row.sector || 'Government procurement').trim().slice(0, 100),
      tenderNumber: String(row.tenderNumber || externalId).trim().slice(0, 180),
      summary: String(row.summary || '').trim().slice(0, 3000),
      publishedAt: row.publishedAt || null,
      closingAt: row.closingAt || null,
      sourceUrl: new URL(row.sourceUrl).toString(),
      applicationUrl: row.applicationUrl && isOfficialMompUrl(row.applicationUrl) ? new URL(row.applicationUrl).toString() : null,
      language: row.language === 'en' ? 'en' : 'ar',
      documents: docs.map(doc => ({
        label: String(doc.label || 'وثيقة العطاء').trim().slice(0, 240),
        url: new URL(doc.url).toString(),
        availability: 'public-source-link'
      }))
    };
  }).filter(Boolean);
}

function persistMompRows(rows, db = getDB()) {
  const normalized = normalizeMompRows(rows);
  const upsert = db.prepare(\`
    INSERT INTO tender_opportunities
      (id,source_key,external_id,title,authority,country,sector,tender_number,summary,
       published_at,closing_at,source_url,application_url,status,language)
    VALUES
      (@rowId,'egypt-momp',@externalId,@title,@authority,'EG',@sector,@tenderNumber,
       @summary,@publishedAt,@closingAt,@sourceUrl,@applicationUrl,'open',@language)
    ON CONFLICT(source_key,external_id) DO UPDATE SET
      title=excluded.title,authority=excluded.authority,country='EG',sector=excluded.sector,
      tender_number=excluded.tender_number,summary=excluded.summary,
      published_at=excluded.published_at,closing_at=excluded.closing_at,
      source_url=excluded.source_url,application_url=excluded.application_url,
      language=excluded.language,updated_at=unixepoch()
    WHERE tender_opportunities.country='EG'
  \`);
  const docUpsert = db.prepare(\`
    INSERT INTO tender_opportunity_public_documents
      (id,opportunity_id,label,document_url,availability)
    VALUES (@id,@opportunityId,@label,@documentUrl,@availability)
    ON CONFLICT(opportunity_id,document_url) DO UPDATE SET
      label=excluded.label,availability=excluded.availability
  \`);
  const tx = db.transaction(items => {
    let added = 0, updated = 0, documentsFound = 0;
    for (const row of items) {
      const old = db.prepare('SELECT id,country FROM tender_opportunities WHERE source_key=? AND external_id=?')
        .get(SOURCE_KEY, row.externalId);
      if (old && old.country !== 'EG') throw new Error('MOMP source-key collision with a non-Egypt record; transaction rolled back.');
      const opportunityId = old ? old.id : uid('opp_');
      upsert.run({ rowId: opportunityId, ...row });
      if (old) updated++; else added++;
      for (const doc of row.documents) {
        docUpsert.run({
          id: uid('oppdoc_'), opportunityId, label: doc.label,
          documentUrl: doc.url, availability: doc.availability
        });
        documentsFound++;
      }
    }
    return { added, updated, documentsFound };
  });
  const result = tx(normalized);
  return { ...result, received: normalized.length, normalized: normalized.length, source: SOURCE_KEY };
}

module.exports = { SOURCE_KEY, normalizeMompRows, persistMompRows, parseMompTenderDocuments };
