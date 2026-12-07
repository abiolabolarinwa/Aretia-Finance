/**
 * The words of every GiftCard notification, made only from a confirmed chain change (api/_giftcard.ts `record`). One builder, so the
 * in-app list and push say the same thing. Names come from Aretia usernames; amounts are already formatted USDC.
 */
export interface Party {
  username: string | null;
  displayName: string | null;
}
export interface NotifyFacts {
  amount: string;
  sender: Party;
  recipient: Party;
  senderProfile: string;
  recipientProfile: string;
}
export interface GiftNotice {
  profile: string;
  kind: string;
  title: string;
  body: string;
}

const nameOf = (p: Party): string => p.displayName || (p.username ? `@${p.username}` : 'Someone');

export function giftNotifications(kind: string, f: NotifyFacts): GiftNotice[] {
  const usd = `$${f.amount} USDC`;
  const s = nameOf(f.sender);
  const r = nameOf(f.recipient);
  const to = (profile: string, k: string, title: string, body: string): GiftNotice => ({ profile, kind: k, title, body });
  switch (kind) {
    case 'created':
      return [to(f.senderProfile, 'submitted', 'Gift transaction sent', `Your ${usd} gift to ${r} is being confirmed on-chain.`)];
    case 'funded':
      return [
        to(f.recipientProfile, 'received', "You've received a gift!", `${s} sent you ${usd}. Open Aretia GiftCard to see your gift.`),
        to(f.senderProfile, 'confirmed', 'Your gift is on its way', `Your ${usd} gift to ${r} is locked on-chain and waiting for them.`),
      ];
    case 'accepted':
      return [
        to(f.senderProfile, 'accepted', 'Your gift was accepted!', `Your ${usd} gift to ${r} has been accepted.`),
        to(f.recipientProfile, 'redeemed', 'Gift successfully redeemed', `${usd} has been transferred to your wallet.`),
      ];
    case 'declined':
      return [to(f.senderProfile, 'declined', 'Your gift was declined', `${r} declined your ${usd} gift. You can take it back from GiftCard.`)];
    case 'cancelled':
      return [
        to(f.recipientProfile, 'cancelled', 'A gift was cancelled', `${s} cancelled the ${usd} gift to you.`),
        to(f.senderProfile, 'cancelled-own', 'Gift cancelled', `${usd} is back in your wallet.`),
      ];
    case 'refunded':
      return [to(f.senderProfile, 'refunded', 'Gift refunded', `${usd} from your gift to ${r} is back in your wallet.`)];
    case 'expired':
      return [
        to(f.senderProfile, 'expired', 'GiftCard expired', `The ${usd} gift card you created has expired and is eligible for a refund.`),
        to(f.recipientProfile, 'expired-recipient', 'A gift expired', `The ${usd} gift from ${s} expired before it was accepted.`),
      ];
    case 'failed':
      return [to(f.senderProfile, 'failed', 'Gift transaction failed', `Your ${usd} gift to ${r} could not be confirmed as you set it up. Open the gift to check the transaction on the explorer.`)];
    default:
      return [];
  }
}
