import { type StoreCard, cardExpiry, cardName, cardStatusLabel, usd } from "@/lib/cards";

const faces = ["from-navy-900 to-[#2a1b5c]", "from-[#1a0b3d] to-[#5b1648]", "from-[#05203f] to-[#0b3a5c]", "from-[#2b0b2a] to-navy-900"];
const faceOf = (id: string) => faces[[...id].reduce((sum, char) => sum + char.charCodeAt(0), 0) % faces.length];

/** A virtual card drawn as a card: its name, state, the last four digits, balance, expiry and brand; never the full number. */
export function CardFace({ card, className = "" }: { card: StoreCard; className?: string }) {
  return (
    <div
      className={`relative flex aspect-[1.586] w-full max-w-sm flex-col justify-between overflow-hidden rounded-3xl bg-gradient-to-br p-5 text-white ${faceOf(card.id)} ${className}`}
      aria-label={`${cardName(card)} ending ${card.last4 ?? "soon"}, ${usd(card.balance)}, ${cardStatusLabel(card)}`}
      role="img"
    >
      <span aria-hidden="true" className="absolute -right-16 -top-16 size-56 rounded-full bg-brand-500/20" />
      <div className="relative flex items-center justify-between gap-2">
        <span className="truncate text-xs font-bold uppercase tracking-[0.15em] text-white/70">{cardName(card)}</span>
        <span className="shrink-0 rounded-full border border-white/40 px-2.5 py-0.5 text-xs">{cardStatusLabel(card)}</span>
      </div>
      <span aria-hidden="true" className="relative h-7 w-10 rounded-md bg-[#e8c36a]/85" />
      <p className="relative font-mono text-lg tracking-[0.2em]">•••• •••• •••• {card.last4 ?? "••••"}</p>
      <div className="relative flex items-end justify-between">
        <div>
          <p className="text-[10px] uppercase tracking-wider text-white/60">Balance</p>
          <p className="text-lg font-bold">{usd(card.balance)}</p>
        </div>
        <div className="text-right">
          <p className="text-xs text-white/70">{cardExpiry(card)}</p>
          <p className="font-extrabold uppercase tracking-wider">{card.brand}</p>
        </div>
      </div>
    </div>
  );
}
