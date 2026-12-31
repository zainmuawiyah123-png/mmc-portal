'use strict';

function normalizeReference(value) {
  return String(value || '').trim().replace(/\\s+/g, ' ').toLocaleLowerCase('en');
}

function assertSharedCoordinateReference(modelA, modelB) {
  const referenceA = String(modelA?.model_reference || '').trim();
  const referenceB = String(modelB?.model_reference || '').trim();
  if (!referenceA || !referenceB) {
    const error = new Error('أدخل مرجع الإحداثيات المشترك نفسه في حقل Model / Revision Reference لكلا النموذجين قبل كشف التعارضات.');
    error.code = 'BIM_COORDINATE_REFERENCE_REQUIRED';
    throw error;
  }
  if (normalizeReference(referenceA) !== normalizeReference(referenceB)) {
    const error = new Error('مرجعا الإحداثيات للنموذجين مختلفان. وحّد مرجع الإحداثيات/نقطة الأصل بعد التحقق من التسجيل المكاني ثم أعد المقارنة.');
    error.code = 'BIM_COORDINATE_REFERENCE_MISMATCH';
    throw error;
  }
  return {
    declaredReference: referenceA,
    validation: 'matching-user-declared-reference',
    geometricallyVerified: false,
    notice: 'تطابق المرجع المعلن شرط أولي فقط؛ لا يثبت وحده صحة التحويل أو تطابق CRS ونقطة الأصل والدوران.'
  };
}

module.exports = { normalizeReference, assertSharedCoordinateReference };
