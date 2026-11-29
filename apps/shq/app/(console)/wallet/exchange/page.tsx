import { permanentRedirect } from "next/navigation";

/** The exchange left SHQ with crypto: old links and bookmarks land on the wallet. */
export default function WalletExchangeGone() {
  permanentRedirect("/wallet");
}
