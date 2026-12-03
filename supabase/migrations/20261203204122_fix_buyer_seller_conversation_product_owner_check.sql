-- Ensure a buyer-seller conversation can only reference the seller who owns
-- the active product being discussed. The previous predicate compared
-- products.seller_id to itself, which did not validate the supplied seller_id.

DROP POLICY IF EXISTS "Buyers can start valid Noble conversations"
ON public.noble_conversations;

CREATE POLICY "Buyers can start valid Noble conversations"
ON public.noble_conversations
FOR INSERT
TO authenticated
WITH CHECK (
  buyer_id = (SELECT auth.uid())
  AND (
    (
      conversation_type = 'support'
      AND seller_id IS NULL
      AND product_id IS NULL
    )
    OR
    (
      conversation_type = 'buyer_seller'
      AND seller_id IS NOT NULL
      AND product_id IS NOT NULL
      AND EXISTS (
        SELECT 1
        FROM public.products AS p
        WHERE p.id = noble_conversations.product_id
          AND p.seller_id = noble_conversations.seller_id
          AND p.status = 'active'
      )
    )
  )
);
