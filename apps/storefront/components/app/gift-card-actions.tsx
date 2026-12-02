import type { StoreNavigationGroup } from "@bitocard/api-client/storefront";

/** The catalogue's gift card group. */
export const giftCardGroup = "gift-cards";

/** The Sell screen: only the cards the store buys (never the catalogue's cards on sale), chosen by category, then submitted. */
export const sellCatalogHref = "/account/sell";

/** How many gift cards are on sale in the group, from the menu's own counts. */
export function giftCardCount(group: StoreNavigationGroup | undefined) {
  return group?.categories.reduce((sum, category) => sum + (category.on_sale ? category.products : 0), 0) ?? 0;
}
