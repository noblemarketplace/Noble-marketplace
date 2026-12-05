create or replace function public.noble_product_keyword_screen()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_text text;
  v_terms text[] := array[
    'firearm','firearms','ammunition','explosive','explosives','grenade','bomb',
    'switchblade','taser','pepper spray','illegal weapon','cocaine','heroin',
    'methamphetamine','marijuana','cannabis','thc','magic mushrooms',
    'counterfeit','fake designer','replica branded','forged document','fake documents',
    'stolen account','hacked account','fake currency','spyware','hidden camera',
    'poison','cyanide','dangerous pesticide','radioactive material','unapproved medicine',
    'anabolic steroids','dnp diet pills','pseudoephedrine','liquor','wine','beer',
    'vape','nicotine pouch','cigarette','tobacco'
  ];
  v_term text;
  v_matches text[] := array[]::text[];
begin
  v_text := lower(coalesce(new.title,'') || ' ' || coalesce(new.description,'') || ' ' || coalesce(new.category,''));

  foreach v_term in array v_terms loop
    if v_text ~* ('(^|[^[:alnum:]])' || v_term || '([^[:alnum:]]|$)') then
      v_matches := array_append(v_matches, v_term);
    end if;
  end loop;

  new.listing_details := jsonb_set(
    coalesce(new.listing_details, '{}'::jsonb),
    '{noble_moderation}',
    jsonb_build_object(
      'engine', 'free_keyword_screen_v1',
      'status', case when cardinality(v_matches) > 0 then 'needs_review' else 'clear' end,
      'matched_terms', to_jsonb(v_matches),
      'checked_at', now()
    ),
    true
  );

  return new;
end;
$$;

drop trigger if exists noble_products_keyword_screen on public.products;

create trigger noble_products_keyword_screen
before insert or update of title, description, category, listing_details
on public.products
for each row
execute function public.noble_product_keyword_screen();
