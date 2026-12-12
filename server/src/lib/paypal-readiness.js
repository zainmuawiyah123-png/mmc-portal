'use strict';

/**
 * Public, non-secret PayPal configuration status.
 * This reports whether required IDs are present; it does not claim that
 * PayPal has validated the remote plans or that a payment has succeeded.
 */
function getPayPalReadiness(paypal = {}) {
  const credentialsConfigured = Boolean(paypal.clientId && paypal.clientSecret);
  const webhookConfigured = Boolean(credentialsConfigured && paypal.webhookId);
  const plans = paypal.plans || {};
  const contractorPlans = {
    starter: Boolean(plans.contractorStarter),
    pro: Boolean(plans.contractorPro),
    enterprise: Boolean(plans.contractorEnterprise)
  };
  return {
    mode: paypal.mode === 'live' ? 'live' : 'sandbox',
    credentialsConfigured,
    webhookConfigured,
    contractorPlans,
    contractorCheckoutConfigured: webhookConfigured && Object.values(contractorPlans).every(Boolean),
    plans: {
      tenders10: Boolean(paypal.planTenders10),
      consultant20: Boolean(plans.consultant20)
    }
  };
}

module.exports = { getPayPalReadiness };
