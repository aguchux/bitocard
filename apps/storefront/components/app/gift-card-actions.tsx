import type { StoreNavigationGroup } from "@bitocard/api-client/storefront";

/** The catalogue's gift card group. */
export const giftCardGroup = "gift-cards";

/** The catalogue's gift cards to choose one to sell: each card then opens on its Sell tab. */
export const sellCatalogHref = `/account/catalog?group=${giftCardGroup}&sell=1`;

/** How many gift cards are on sale in the group, from the menu's own counts. */
export function giftCardCount(group: StoreNavigationGroup | undefined) {
  return group?.categories.reduce((sum, category) => sum + (category.on_sale ? category.products : 0), 0) ?? 0;
}
