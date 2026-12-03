# Noble Marketplace — Buyer Homepage Discovery Feature Status

Last updated: 2026-12-03
Repository: https://github.com/noblemarketplace/Noble-marketplace
Working branch: `buyer-recommendations-safe-work`

## Safety rules

- The `main` branch is preserved and has not been modified by this work.
- All buyer homepage changes are isolated on the working branch.
- Existing storefront, cart, checkout, seller tools, buyer protection and Noble Bot code are not replaced by the recommendation module.
- The recommendation module itself does not change product, order, payment or customer data.
- A separate, narrowly scoped Supabase security migration corrects the buyer-to-seller conversation product-owner check; no existing conversation rows or marketplace records were changed.
- Do not label products as best-selling, trending, discounted, verified, sponsored or top-rated unless the relevant verified source data supports the claim.

## Additional homepage sections: current implementation

These shelves use existing active product listings and category data. They appear only when eligible products exist.

- Daily Discover — latest active listings.
- Today's Top Picks — category-aware recommendation selection.
- Just for You — products from a category the buyer recently explored.
- Handpicked for You — additional active product suggestions.
- Budget-Friendly Finds — currently available listings at or below ₦5,000.
- Recently Added Products — latest active listings.
- Home Essentials — active products in matching home/furniture/kitchen categories.
- Fashion Trends — active products in matching fashion/clothing/shoes/bags categories.
- Tech Gadgets — active products in matching phones/electronics/computers/gaming categories.
- Beauty Favourites — active products in matching beauty/personal-care categories.
- Home and Kitchen Picks — active products in matching home/kitchen categories.
- Gaming Favourites — active products in matching gaming/entertainment categories.
- Popular Categories — category representation from active listing data, not a sales ranking.
- Marketplace Collections — cross-category active listing selection.

## Other requested additional sections: not enabled yet

The following require supporting data or operational rules that are not currently present in the product schema or verified data. They must remain hidden until implemented and tested.

- Deal of the Day, Super Deals, Weekly Best Deals, Hot Trending Deals, Exclusive Offers, Clearance Sale, Overstock Deals, Holiday Specials, Back-to-School Deals, Buy One Get One Free, Bundle Deals, Value Packs — require a promotion/campaign system with valid dates, eligibility, discount price and stock checks.
- Almost Sold Out, Back in Stock — require reliable stock history and restock notifications.
- Popular This Week, Popular This Month, Trending Searches, Hidden Gems — require privacy-aware view/search event collection and ranking rules.
- Top Selling Brands, Official Brand Stores — require brand records and brand-store ownership/verification.
- New Seller Products, Verified Seller Products, Local Seller Deals, International Seller Deals — require seller verification, seller location and fulfilment/cross-border eligibility data.
- Premium Collections, Luxury Products, Staff Picks, Must-Have Products, Customer Favourites, Most Gifted Products, Gift Ideas, Seasonal Collections — require curated collection, verified order, wishlist or campaign data and governance.
- Pre-Order Products, Coming Soon — require explicit product availability states and order rules.
- Price Drop Alerts — require price history and buyer opt-in notifications.
- Products with Free Delivery — require product/seller delivery pricing and serviceability data.
- Top selling / popularity / deal claims must not be inferred from product listing counts.

## Original recommendation system status

- Active products are loaded from the existing `products` table.
- Customer review ratings are computed from existing `reviews` rows.
- Recently viewed product IDs are stored locally in the buyer's browser.
- Category-aware recommendations use browsing history stored on that device.
- Bestseller and paid-order rankings are not enabled until verified paid/completed order analytics are implemented.
- Sponsored placements require a transparent campaign/paid-placement workflow.
- Location recommendations require buyer-selected location and reliable seller fulfilment locations.
- Frequently bought together requires order-item basket analysis.
- Wishlist, seller-follow, brand, promotions and delivery badges require their own data sources.

## Security review and targeted fix

A Supabase security review of project `fqojhufgxeeezsbkjyvb` identified a real defect in the RLS INSERT policy for `public.noble_conversations`: the seller ownership predicate compared `products.seller_id` to itself, so it did not verify that the supplied conversation seller owned the referenced active product.

- Fixed by requiring `products.seller_id = noble_conversations.seller_id` as well as matching the active product ID.
- Applied as migration `20261203204122_fix_buyer_seller_conversation_product_owner_check`.
- Re-read the policy after migration and confirmed the corrected predicate is active.
- No conversation data was edited or deleted.
- The remaining SECURITY DEFINER linter warnings were reviewed. Admin RPCs explicitly check `is_noble_admin()`; buyer order/refund RPCs require `auth.uid()` and constrain the order to that buyer; `seller_can_view_order` checks the caller's own seller ID and is used by RLS. These are intentional privileged helpers, so they were not indiscriminately revoked or changed (doing so could break admin, buyer-refund, or seller order access).
- Supabase still reports leaked-password protection disabled. This is an Auth dashboard setting and was not changed through the database because it is not a database policy/function.
- The informational `order_expiry_settings` RLS-with-no-policy finding remains: RLS currently blocks client row access. Do not add a permissive policy until the intended access pattern is confirmed.
- The multiple-permissive-policy and unused-index findings are performance notices, not proof of a security breach; they need workload-aware review before changing them.

## Current data snapshot at the start of this work

The database inspection returned 3 active products, 0 reviews, 0 paid orders and 1 unpaid order. These counts can change as the marketplace receives real activity. No synthetic ratings, sales, popularity counts or discounts are generated.

## Backup

This working branch is a version-controlled source backup. Download the complete source snapshot as a ZIP from:

https://github.com/noblemarketplace/Noble-marketplace/archive/refs/heads/buyer-recommendations-safe-work.zip

The Supabase SQL migration and Edge Function source files remain versioned in the repository. This ZIP is a source-code backup, not a live database-data export or secrets backup. Never place service-role keys, passwords, payment secrets or private customer data in a source archive.
