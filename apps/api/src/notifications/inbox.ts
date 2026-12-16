import type { NotificationSeverity, ResellerRole } from '../generated/prisma/client.js';

type ResellerType = {
  realm: 'reseller';
  /** Reseller staff roles who see it, besides the owner (who sees every reseller notification). */
  roles: ResellerRole[];
  severity: NotificationSeverity;
  label: string;
};

type AdminType = {
  realm: 'admin';
  /** Admin roles who see it, besides super admins (who see every admin notification). */
  roles: string[];
  severity: NotificationSeverity;
  label: string;
};

type PersonalType = {
  /** Only the person it is about, in their own realm, whatever their role. */
  realm: 'personal';
  severity: NotificationSeverity;
  label: string;
};

type CustomerType = {
  /**
   * A hosted-storefront customer, about their own orders and account at one store. Shown under the store's brand
   * (name, address, logo); never names BitoCard's suppliers or costs. Sent once customer accounts exist (hosted
   * checkout, M10; gift-card sales later), with `InboxService.customer`.
   */
  realm: 'customer';
  severity: NotificationSeverity;
  label: string;
  /** Pushed unless the customer turns it off. */
  push: boolean;
  /** Always pushed (security notices). */
  locked?: boolean;
};

/**
 * Every in-app notification, who sees it and how serious it is. Recipients are worked out when it is created: reseller
 * notifications go to the owner plus the members whose role is listed; admin ones to super admins plus the listed admin
 * roles; personal ones to the one person; customer ones to the one storefront customer. A new notification needs its
 * entry here (and in AGENTS.md).
 */
export const notificationTypes = {
  // Reseller accounts ------------------------------------------------------------------------------------------------
  'domain.purchased': { realm: 'reseller', roles: ['admin'], severity: 'success', label: 'Domain bought' },
  'domain.purchase_failed': { realm: 'reseller', roles: ['admin'], severity: 'warning', label: 'Domain purchase failed' },
  'domain.active': { realm: 'reseller', roles: ['admin'], severity: 'success', label: 'Store live on its domain' },
  'domain.renewal_due': { realm: 'reseller', roles: ['admin', 'finance'], severity: 'warning', label: 'Domain renewal due' },
  'domain.renewed': { realm: 'reseller', roles: ['admin', 'finance'], severity: 'success', label: 'Domain renewed' },
  'domain.renewal_failed': { realm: 'reseller', roles: ['admin', 'finance'], severity: 'critical', label: 'Domain renewal failed' },
  'domain.expired': { realm: 'reseller', roles: ['admin', 'finance'], severity: 'critical', label: 'Domain expired' },
  'domain.suspended': { realm: 'reseller', roles: ['admin'], severity: 'critical', label: 'Domain suspended' },
  'store.sandbox_without_domain': { realm: 'reseller', roles: ['admin'], severity: 'critical', label: 'Store back in the sandbox' },
  'account.suspended': { realm: 'reseller', roles: ['admin', 'developer', 'finance', 'support'], severity: 'critical', label: 'Account suspended' },
  'account.reinstated': { realm: 'reseller', roles: ['admin', 'developer', 'finance', 'support'], severity: 'success', label: 'Account no longer suspended' },
  'connection.approved': { realm: 'reseller', roles: ['admin'], severity: 'success', label: 'Own integration approved' },
  'connection.rejected': { realm: 'reseller', roles: ['admin'], severity: 'warning', label: 'Own integration rejected' },
  'connection.suspended': { realm: 'reseller', roles: ['admin'], severity: 'critical', label: 'Own integration suspended' },
  'connection.reinstated': { realm: 'reseller', roles: ['admin'], severity: 'success', label: 'Own integration reinstated' },
  'connection.sync_failed': { realm: 'reseller', roles: ['admin', 'developer'], severity: 'warning', label: 'Own catalogue sync failed' },
  'supplier_notification.failed': { realm: 'reseller', roles: ['admin', 'developer'], severity: 'warning', label: 'Supplier notification not processed' },
  'order.needs_review': { realm: 'reseller', roles: ['admin', 'support'], severity: 'warning', label: 'Order outcome unclear' },
  'top_up.credited': { realm: 'reseller', roles: ['finance'], severity: 'success', label: 'Wallet topped up' },
  'reserved_account.opened': { realm: 'reseller', roles: ['finance'], severity: 'success', label: 'Account number ready' },
  'reserved_account.validation_failed': { realm: 'reseller', roles: ['finance'], severity: 'warning', label: 'Account number not opened: details not validated' },
  'store.checkout_refused': { realm: 'reseller', roles: ['admin', 'finance'], severity: 'warning', label: 'Store order turned away' },
  'payout.paid': { realm: 'reseller', roles: ['finance'], severity: 'success', label: 'Withdrawal paid' },
  'payout.failed': { realm: 'reseller', roles: ['finance'], severity: 'critical', label: 'Withdrawal failed' },
  'bank_account.added': { realm: 'reseller', roles: ['finance'], severity: 'info', label: 'Payout bank account added' },
  'card.declined': { realm: 'reseller', roles: ['admin', 'finance'], severity: 'warning', label: 'Business card payment declined' },
  'card.load_failed': { realm: 'reseller', roles: ['admin', 'finance'], severity: 'warning', label: 'Business card load did not go through' },
  'card.revealed': { realm: 'reseller', roles: ['admin', 'finance'], severity: 'warning', label: 'Business card details shown' },
  'card.frozen': { realm: 'reseller', roles: ['admin', 'finance'], severity: 'critical', label: 'Business card frozen by BitoCard' },
  'dispute.opened': { realm: 'reseller', roles: ['admin', 'support'], severity: 'warning', label: 'Customer dispute opened' },
  'dispute.updated': { realm: 'reseller', roles: ['admin', 'support'], severity: 'info', label: 'Dispute updated' },
  'support.ticket_created': { realm: 'reseller', roles: ['admin', 'support'], severity: 'info', label: 'New support ticket' },
  'support.ticket_replied': { realm: 'reseller', roles: ['admin', 'support'], severity: 'info', label: 'Support ticket reply' },
  'support.ticket_updated': { realm: 'reseller', roles: ['admin', 'support'], severity: 'info', label: 'Support ticket updated' },
  'support.ticket_assigned': { realm: 'reseller', roles: ['admin', 'support', 'finance', 'developer'], severity: 'info', label: 'Support ticket handed to you' },
  'support.chat_waiting': { realm: 'reseller', roles: ['admin', 'support'], severity: 'warning', label: 'A customer is waiting in chat' },
  'support.chat_replied': { realm: 'reseller', roles: ['admin', 'support'], severity: 'info', label: 'BitoCard replied in chat' },
  'support.bot_paused': { realm: 'reseller', roles: ['admin'], severity: 'warning', label: 'Assistant paused' },
  'support.knowledge_stale': { realm: 'reseller', roles: ['admin'], severity: 'info', label: 'Assistant knowledge out of date' },
  'resale.message_received': { realm: 'reseller', roles: ['admin', 'support'], severity: 'info', label: 'New message from a supplier' },
  'resale.deal_offered': { realm: 'reseller', roles: ['admin'], severity: 'info', label: 'A supplier offered you a deal' },
  'resale.deal_ended': { realm: 'reseller', roles: ['admin'], severity: 'info', label: 'A supplier deal ended' },
  'resale.note_decided': { realm: 'reseller', roles: ['admin'], severity: 'info', label: 'A supplier decided on your note' },
  'resale.listing_unavailable': { realm: 'reseller', roles: ['admin'], severity: 'warning', label: 'A resale listing stopped selling' },
  'resale.supplier_stopped': { realm: 'reseller', roles: ['admin'], severity: 'warning', label: 'A supplier stopped your reselling' },
  'resale.order_new': { realm: 'reseller', roles: ['admin', 'support'], severity: 'info', label: 'New resale order' },
  'resale.order_updated': { realm: 'reseller', roles: ['admin', 'support'], severity: 'info', label: 'Resale order updated' },
  'resale.order_message': { realm: 'reseller', roles: ['admin', 'support'], severity: 'info', label: 'New message on a resale order' },
  'chargeback.opened': { realm: 'reseller', roles: ['finance'], severity: 'critical', label: 'Chargeback opened' },
  'chargeback.closed': { realm: 'reseller', roles: ['finance'], severity: 'warning', label: 'Chargeback decided' },
  'invoice.closed': { realm: 'reseller', roles: ['finance'], severity: 'warning', label: 'Invoice to pay' },
  'invoice.overdue': { realm: 'reseller', roles: ['finance'], severity: 'critical', label: 'Invoice overdue' },
  'webhook_endpoint.disabled': { realm: 'reseller', roles: ['admin', 'developer'], severity: 'critical', label: 'Webhook endpoint disabled' },
  'verification.updated': { realm: 'reseller', roles: [], severity: 'info', label: 'Identity check updated' },
  'kyc.customer_submitted': { realm: 'reseller', roles: ['admin'], severity: 'info', label: 'Customer identity check to review' },
  'team.member_joined': { realm: 'reseller', roles: ['admin'], severity: 'info', label: 'Team member joined' },
  'fee.refunded': { realm: 'reseller', roles: ['finance'], severity: 'info', label: 'BitoCard fee refunded' },

  // Personal (security) ----------------------------------------------------------------------------------------------
  'security.password_changed': { realm: 'personal', severity: 'warning', label: 'Password changed' },
  'security.email_changed': { realm: 'personal', severity: 'warning', label: 'Sign-in email changed' },
  'security.email_added': { realm: 'personal', severity: 'warning', label: 'Email address added' },
  'security.phone_added': { realm: 'personal', severity: 'warning', label: 'Phone number added or made primary' },
  'security.two_step_changed': { realm: 'personal', severity: 'warning', label: 'Two-step sign-in changed' },

  // BitoCard admins --------------------------------------------------------------------------------------------------
  'admin.reseller.signed_up': { realm: 'admin', roles: ['operations', 'support'], severity: 'info', label: 'New reseller' },
  'admin.reseller.ready_to_activate': { realm: 'admin', roles: ['operations'], severity: 'warning', label: 'Verified reseller to activate' },
  'admin.store.address_failed': { realm: 'admin', roles: ['operations'], severity: 'warning', label: 'Store address not set up' },
  'admin.domain.renewal_unclear': { realm: 'admin', roles: ['operations', 'finance'], severity: 'warning', label: 'Domain renewal unconfirmed' },
  'admin.connection.review': { realm: 'admin', roles: ['operations'], severity: 'warning', label: 'Own integration to review' },
  'admin.verification.review': { realm: 'admin', roles: ['operations'], severity: 'warning', label: 'Identity check to review' },
  'admin.kyc.submitted': { realm: 'admin', roles: ['operations', 'support'], severity: 'info', label: 'BitoCard Verify check to review' },
  'admin.order.needs_review': { realm: 'admin', roles: ['operations', 'support'], severity: 'warning', label: 'Order in the exception queue' },
  'admin.supplier_notification.failed': { realm: 'admin', roles: ['operations'], severity: 'warning', label: 'Supplier notification not processed' },
  'admin.payout.failed': { realm: 'admin', roles: ['finance'], severity: 'critical', label: 'Withdrawal failed' },
  'admin.checkout.refund_stuck': { realm: 'admin', roles: ['finance'], severity: 'critical', label: 'Customer refund refused' },
  'admin.order.cost_mismatch': { realm: 'admin', roles: ['finance', 'operations'], severity: 'warning', label: 'Supplier charged a different amount' },
  'admin.dispute.escalated': { realm: 'admin', roles: ['support', 'operations', 'finance'], severity: 'warning', label: 'Dispute escalated' },
  'admin.classifieds.dispute_opened': { realm: 'admin', roles: ['support', 'operations', 'finance'], severity: 'warning', label: 'BitoCard Shop Safe pay dispute opened' },
  'admin.classifieds.dispute_message': { realm: 'admin', roles: ['support', 'operations', 'finance'], severity: 'info', label: 'New message on a BitoCard Shop dispute' },
  'admin.classifieds.same_person': { realm: 'admin', roles: ['support', 'operations'], severity: 'warning', label: 'Safe pay refused: one person on both sides' },
  'admin.classifieds.seller_limited': { realm: 'admin', roles: ['support', 'operations'], severity: 'warning', label: 'BitoCard Shop seller reached the Safe pay strike limit' },
  'admin.classifieds.resale_store_report': { realm: 'admin', roles: ['support', 'operations'], severity: 'warning', label: 'A Resale shop was reported' },
  'admin.classifieds.payout_review': { realm: 'admin', roles: ['finance'], severity: 'warning', label: 'BitoCard Shop payout waiting for review' },
  'admin.dispute.updated': { realm: 'admin', roles: ['support', 'operations', 'finance'], severity: 'info', label: 'Dispute updated' },
  'admin.support.ticket_created': { realm: 'admin', roles: ['support', 'operations'], severity: 'info', label: 'New support ticket for BitoCard' },
  'admin.support.ticket_replied': { realm: 'admin', roles: ['support', 'operations'], severity: 'info', label: 'Support ticket reply' },
  'admin.support.ticket_assigned': { realm: 'admin', roles: ['support', 'operations', 'finance'], severity: 'info', label: 'Support ticket assigned to you or your team' },
  'admin.support.chat_waiting': { realm: 'admin', roles: ['support', 'operations'], severity: 'warning', label: 'Someone is waiting in chat' },
  'admin.support.issue_closed': { realm: 'admin', roles: ['support', 'operations'], severity: 'info', label: 'Engineering closed a ticket’s issue' },
  'admin.chargeback.opened': { realm: 'admin', roles: ['finance'], severity: 'warning', label: 'Chargeback opened' },
  'admin.payment.gateway_refused': { realm: 'admin', roles: ['finance', 'operations'], severity: 'warning', label: 'A payment gateway refused to open a payment' },
  'admin.identity.provider_refused': { realm: 'admin', roles: ['operations'], severity: 'warning', label: 'An identity provider refused to start a check' },
  'admin.payment.unmatched': { realm: 'admin', roles: ['finance'], severity: 'warning', label: 'Payment that could not be credited' },
  'admin.payment.unmatched_refund_stuck': { realm: 'admin', roles: ['finance'], severity: 'critical', label: 'Refund of an uncredited payment refused' },
  'admin.reserved_account.unmatched_deposit': { realm: 'admin', roles: ['finance', 'operations'], severity: 'warning', label: 'Bank transfer to an account number not credited' },
  'admin.sms.delivery_failed': { realm: 'admin', roles: ['operations'], severity: 'warning', label: 'A text message was not delivered' },
  'admin.helen.suspects': { realm: 'admin', roles: ['operations', 'support'], severity: 'warning', label: 'Helen found suspicious accounts' },
  'admin.fraud.recipient_flood': { realm: 'admin', roles: ['operations', 'support'], severity: 'warning', label: 'Top-up refused: one number, many accounts' },
  'admin.tax.rate_unconfirmed': { realm: 'admin', roles: ['finance', 'operations'], severity: 'warning', label: 'Sale refused: tax rate not confirmed' },
  'admin.fx.paused': { realm: 'admin', roles: ['finance'], severity: 'critical', label: 'Conversions paused' },
  'admin.vpn.attention': { realm: 'admin', roles: ['operations', 'support'], severity: 'warning', label: 'VPN account needs attention' },
  'admin.vpn.credit_low': { realm: 'admin', roles: ['operations', 'finance'], severity: 'critical', label: 'VPN supplier credit low' },
  'admin.customer_payout.unclear': { realm: 'admin', roles: ['finance'], severity: 'critical', label: 'Customer bank payout outcome unclear' },
  'admin.tremendous.delivery_failed': { realm: 'admin', roles: ['finance', 'operations'], severity: 'warning', label: 'Tremendous reward email not delivered' },
  'admin.card.reconciliation_mismatch': { realm: 'admin', roles: ['finance', 'operations'], severity: 'critical', label: 'Card reconciliation differences' },
  'admin.card.float_low': { realm: 'admin', roles: ['finance', 'operations'], severity: 'critical', label: 'Card float below its floor' },
  'admin.card.movement_unclear': { realm: 'admin', roles: ['finance'], severity: 'warning', label: 'Card load or unload unclear' },
  'admin.card.risk': { realm: 'admin', roles: ['operations', 'finance'], severity: 'critical', label: 'Card frozen for risk' },
  'admin.card.dispute': { realm: 'admin', roles: ['finance', 'operations'], severity: 'warning', label: 'Card dispute needs attention' },
  'admin.wallet.manual_top_up': { realm: 'admin', roles: ['finance'], severity: 'info', label: 'Wallet topped up by hand' },
  'admin.wallet.bank_deposit_sent': { realm: 'admin', roles: ['finance', 'operations'], severity: 'warning', label: 'A customer says they paid a bank deposit' },
  'admin.airtime.sale_sent': { realm: 'admin', roles: ['operations'], severity: 'info', label: 'A seller sent airtime to check' },
  'admin.airtime.purchase_paid': { realm: 'admin', roles: ['operations'], severity: 'warning', label: 'Airtime to send to a buyer' },
  'admin.airtime.overdue': { realm: 'admin', roles: ['operations'], severity: 'warning', label: 'Airtime trade past its hour' },
  'admin.airtime.seller_paused': { realm: 'admin', roles: ['operations'], severity: 'warning', label: 'An airtime seller was paused after strikes' },
  'admin.catalogue.sync_attention': { realm: 'admin', roles: ['operations'], severity: 'warning', label: 'Nightly catalogue sync needs a look' },
  'admin.supplier.funded': { realm: 'admin', roles: ['finance', 'operations'], severity: 'info', label: 'Supplier funded by hand' },

  // Storefront customers (baselined: sent once customer accounts exist) -----------------------------------------------
  'customer.order.completed': { realm: 'customer', severity: 'success', label: 'Order delivered', push: true },
  'customer.order.failed': { realm: 'customer', severity: 'warning', label: 'Order could not be completed', push: true },
  'customer.dispute.updated': { realm: 'customer', severity: 'info', label: 'Dispute updated', push: true },
  'customer.support.ticket_replied': { realm: 'customer', severity: 'info', label: 'Reply to your support ticket', push: true },
  'customer.support.ticket_resolved': { realm: 'customer', severity: 'success', label: 'Support ticket resolved', push: true },
  'customer.support.chat_replied': { realm: 'customer', severity: 'info', label: 'Reply in chat', push: true },
  'customer.order.refunded': { realm: 'customer', severity: 'info', label: 'Order refunded', push: true },
  'customer.wallet.credited': { realm: 'customer', severity: 'success', label: 'Money added to your wallet', push: true },
  'customer.wallet.account_opened': { realm: 'customer', severity: 'success', label: 'Your account number is ready', push: true },
  'customer.wallet.validation_failed': { realm: 'customer', severity: 'warning', label: 'Account number not opened: details not validated', push: true },
  'customer.promotion.credited': { realm: 'customer', severity: 'success', label: 'Bonuses added to your wallet', push: true },
  'customer.wallet.bank_deposit_rejected': { realm: 'customer', severity: 'warning', label: 'Bank deposit not credited', push: true },
  'customer.classifieds.listing_live': { realm: 'customer', severity: 'success', label: 'Your BitoCard Shop ad is live', push: true },
  'customer.classifieds.listing_rejected': { realm: 'customer', severity: 'warning', label: 'Your BitoCard Shop ad needs changes', push: true },
  'customer.classifieds.listing_removed': { realm: 'customer', severity: 'warning', label: 'Your BitoCard Shop ad was removed', push: true },
  'customer.classifieds.message': { realm: 'customer', severity: 'info', label: 'New BitoCard Shop message', push: true },
  'customer.classifieds.offer': { realm: 'customer', severity: 'info', label: 'New offer on BitoCard Shop', push: true },
  'customer.classifieds.offer_accepted': { realm: 'customer', severity: 'success', label: 'Your BitoCard Shop offer was accepted', push: true },
  'customer.classifieds.offer_declined': { realm: 'customer', severity: 'info', label: 'Your BitoCard Shop offer was declined', push: true },
  'customer.classifieds.order_requested': { realm: 'customer', severity: 'info', label: 'Safe pay request on BitoCard Shop', push: true },
  'customer.classifieds.order_accepted': { realm: 'customer', severity: 'success', label: 'Safe pay request accepted: pay now', push: true },
  'customer.classifieds.order_declined': { realm: 'customer', severity: 'warning', label: 'Safe pay request declined', push: true },
  'customer.classifieds.order_lapsed': { realm: 'customer', severity: 'warning', label: 'Safe pay request ended', push: true },
  'customer.classifieds.order_cancelled': { realm: 'customer', severity: 'warning', label: 'Safe pay order cancelled', push: true },
  'customer.classifieds.order_paid': { realm: 'customer', severity: 'success', label: 'Safe pay order paid: hand it over', push: true },
  'customer.classifieds.order_sent': { realm: 'customer', severity: 'info', label: 'Your Safe pay order was sent', push: true },
  'customer.classifieds.order_reminder': { realm: 'customer', severity: 'warning', label: 'A Safe pay deadline is near', push: true },
  'customer.classifieds.order_released': { realm: 'customer', severity: 'success', label: 'Safe pay money released', push: true },
  'customer.classifieds.order_refunded': { realm: 'customer', severity: 'info', label: 'Safe pay order refunded', push: true },
  'customer.classifieds.order_disputed': { realm: 'customer', severity: 'warning', label: 'A Safe pay order is disputed', push: true },
  'customer.classifieds.dispute_message': { realm: 'customer', severity: 'info', label: 'New message on a Safe pay dispute', push: true },
  'customer.classifieds.order_message': { realm: 'customer', severity: 'info', label: 'New message on a resale order', push: true },
  'customer.classifieds.shipment': { realm: 'customer', severity: 'info', label: 'Your parcel’s tracking was updated', push: true },
  'customer.purchase.updated': { realm: 'customer', severity: 'info', label: 'Your order was updated', push: true },
  'customer.purchase.message': { realm: 'customer', severity: 'info', label: 'New message from the store about your order', push: true },
  'customer.classifieds.dispute_decided': { realm: 'customer', severity: 'info', label: 'Safe pay dispute decided', push: true },
  'customer.classifieds.safe_pay_limited': { realm: 'customer', severity: 'warning', label: 'You cannot take Safe pay orders for now', push: true },
  'customer.resale.reseller_added': { realm: 'customer', severity: 'info', label: 'A reseller is selling your listing', push: true },
  'customer.resale.message': { realm: 'customer', severity: 'info', label: 'New message from a reseller', push: true },
  'customer.resale.note_pending': { realm: 'customer', severity: 'info', label: 'A reseller’s note needs your approval', push: true },
  'customer.resale.deal_answered': { realm: 'customer', severity: 'info', label: 'A reseller answered your deal', push: true },
  'customer.gift_card_sale.accepted': { realm: 'customer', severity: 'success', label: 'Gift card sale accepted', push: true },
  'customer.gift_card_sale.declined': { realm: 'customer', severity: 'warning', label: 'Gift card sale declined', push: true },
  'customer.airtime.sale_received': { realm: 'customer', severity: 'success', label: 'Your airtime arrived', push: true },
  'customer.airtime.sale_credited': { realm: 'customer', severity: 'success', label: 'Airtime sale paid to your wallet', push: true },
  'customer.airtime.sale_failed': { realm: 'customer', severity: 'warning', label: 'Airtime sale not completed', push: true },
  'customer.airtime.purchase_delivered': { realm: 'customer', severity: 'success', label: 'Airtime sent', push: true },
  'customer.airtime.purchase_refunded': { realm: 'customer', severity: 'warning', label: 'Airtime purchase refunded', push: true },
  'customer.gift.claimed': { realm: 'customer', severity: 'success', label: 'Your gift was claimed', push: true },
  'customer.gift.failed': { realm: 'customer', severity: 'warning', label: 'Your gift could not be delivered', push: true },
  'customer.gift.expired': { realm: 'customer', severity: 'info', label: 'Your gift ended unclaimed', push: true },
  'customer.gift.needs_funds': { realm: 'customer', severity: 'warning', label: 'Your gift needs a little more', push: true },
  'customer.airtime.selling_paused': { realm: 'customer', severity: 'warning', label: 'Selling airtime paused or resumed', push: true },
  'customer.payout.paid': { realm: 'customer', severity: 'success', label: 'Money sent to your bank', push: true },
  'customer.payout.failed': { realm: 'customer', severity: 'warning', label: 'Bank payout failed', push: true },
  'customer.payout.delivery_failed': { realm: 'customer', severity: 'warning', label: 'Withdrawal email not delivered', push: true },
  'customer.card.holder_updated': { realm: 'customer', severity: 'info', label: 'Card check updated', push: true },
  'customer.card.ready': { realm: 'customer', severity: 'info', label: 'Virtual card ready', push: true },
  'customer.card.failed': { realm: 'customer', severity: 'warning', label: 'Virtual card not made', push: true },
  'customer.card.frozen': { realm: 'customer', severity: 'warning', label: 'Virtual card frozen', push: true },
  'customer.card.terminated': { realm: 'customer', severity: 'warning', label: 'Virtual card closed', push: true },
  'customer.card.funded': { realm: 'customer', severity: 'info', label: 'Card loaded', push: true },
  'customer.card.load_failed': { realm: 'customer', severity: 'warning', label: 'Card load did not go through', push: true },
  'customer.card.unloaded': { realm: 'customer', severity: 'info', label: 'Money moved from a card', push: true },
  'customer.card.declined': { realm: 'customer', severity: 'warning', label: 'Card payment declined', push: true },
  'customer.card.decline_warning': { realm: 'customer', severity: 'warning', label: 'Card declined twice in a day', push: true },
  'customer.security.card_revealed': { realm: 'customer', severity: 'warning', label: 'Card details shown', push: true, locked: true },
  'customer.security.bank_account_added': { realm: 'customer', severity: 'warning', label: 'Bank account added', push: true, locked: true },
  'customer.verification.updated': { realm: 'customer', severity: 'info', label: 'Identity check updated', push: true },
  'customer.security.password_changed': { realm: 'customer', severity: 'warning', label: 'Password changed', push: true, locked: true },
  'customer.security.email_changed': { realm: 'customer', severity: 'warning', label: 'Sign-in email changed', push: true, locked: true },
} satisfies Record<string, ResellerType | AdminType | PersonalType | CustomerType>;

export type NotificationType = keyof typeof notificationTypes;
export type ResellerNotificationType = { [K in NotificationType]: (typeof notificationTypes)[K]['realm'] extends 'reseller' ? K : never }[NotificationType];
export type AdminNotificationType = { [K in NotificationType]: (typeof notificationTypes)[K]['realm'] extends 'admin' ? K : never }[NotificationType];
export type PersonalNotificationType = { [K in NotificationType]: (typeof notificationTypes)[K]['realm'] extends 'personal' ? K : never }[NotificationType];
export type CustomerNotificationType = { [K in NotificationType]: (typeof notificationTypes)[K]['realm'] extends 'customer' ? K : never }[NotificationType];
