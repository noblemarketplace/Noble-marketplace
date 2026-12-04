-- Reference configuration only. No user, order, seller, buyer or payment data is copied.
insert into public.commission_rates(category,commission_percent) values
 ('Accessories',5.00),
 ('Automotive & Accessories',4.00),
 ('Baby & Kids',6.00),
 ('Beauty & Personal Care',6.00),
 ('Books & Stationery',3.00),
 ('Cars & Trucks',4.00),
 ('Computers',3.00),
 ('Computers & Accessories',3.00),
 ('Fashion & Clothing',8.00),
 ('Food & Groceries',4.00),
 ('Gaming',3.00),
 ('Gaming & Entertainment',3.00),
 ('Health & Wellness',6.00),
 ('Home & Furniture',5.00),
 ('Jewellery & Watches',5.00),
 ('Phones',2.00),
 ('Phones & Electronics',2.00),
 ('Real Estate',2.00),
 ('Shoes & Bags',8.00),
 ('Sports & Fitness',4.00)
on conflict (category) do update set commission_percent=excluded.commission_percent;
