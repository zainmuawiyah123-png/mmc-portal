'use strict';
function hasCol(db,table,column){return db.prepare(`PRAGMA table_info(${table})`).all().some(x=>x.name===column);}
function addCol(db,table,column,definition){if(!hasCol(db,table,column))db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);}
function up(db){
 db.exec(`
  CREATE TABLE IF NOT EXISTS contractor_currency_settings(
   company_id TEXT PRIMARY KEY REFERENCES contractor_companies(id) ON DELETE CASCADE,
   base_currency TEXT NOT NULL CHECK(length(base_currency)=3),
   updated_by TEXT REFERENCES users(id) ON DELETE SET NULL,
   updated_at INTEGER NOT NULL DEFAULT(unixepoch())
  );
  CREATE TABLE IF NOT EXISTS contractor_exchange_rates(
   id TEXT PRIMARY KEY,
   company_id TEXT NOT NULL REFERENCES contractor_companies(id) ON DELETE CASCADE,
   from_currency TEXT NOT NULL CHECK(length(from_currency)=3),
   to_currency TEXT NOT NULL CHECK(length(to_currency)=3),
   rate REAL NOT NULL CHECK(rate>0),
   effective_date TEXT NOT NULL,
   source TEXT NOT NULL DEFAULT 'manual',
   note TEXT,
   created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
   created_at INTEGER NOT NULL DEFAULT(unixepoch()),
   UNIQUE(company_id,from_currency,to_currency,effective_date),
   CHECK(from_currency<>to_currency)
  );
  CREATE INDEX IF NOT EXISTS idx_contractor_fx_lookup
   ON contractor_exchange_rates(company_id,from_currency,to_currency,effective_date DESC);
 `);
 addCol(db,'contractor_payroll_runs','base_currency','TEXT');
 addCol(db,'contractor_payroll_runs','fx_rate','REAL');
 addCol(db,'contractor_payroll_runs','base_total_gross','REAL');
 addCol(db,'contractor_payroll_runs','base_total_deductions','REAL');
 addCol(db,'contractor_payroll_runs','base_total_net','REAL');
 db.exec(`
  UPDATE contractor_payroll_runs SET base_currency=currency,fx_rate=1,
   base_total_gross=total_gross,base_total_deductions=total_deductions,
   base_total_net=total_net WHERE base_currency IS NULL;
 `);
 const map={JO:'JOD',SA:'SAR',AE:'AED',KW:'KWD',QA:'QAR',BH:'BHD',OM:'OMR',AU:'AUD',GB:'GBP',US:'USD'};
 const ins=db.prepare('INSERT OR IGNORE INTO contractor_currency_settings(company_id,base_currency) VALUES(?,?)');
 for(const c of db.prepare('SELECT id,country FROM contractor_companies').all())ins.run(c.id,map[c.country]||'USD');
}
module.exports={name:'contractor_payroll_multi_currency',up};
