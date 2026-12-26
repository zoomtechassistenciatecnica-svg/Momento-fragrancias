create extension if not exists pgcrypto;

create table if not exists public.products (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null,
  category text not null,
  sku text not null default '',
  price numeric(12,2) not null check (price >= 0),
  stock integer not null default 0 check (stock >= 0),
  image text,
  emoji text,
  created_at timestamptz not null default now()
);

create table if not exists public.kits (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null,
  sku text not null,
  price numeric(12,2) not null check (price >= 0),
  created_at timestamptz not null default now(),
  unique (user_id, sku)
);

create table if not exists public.kit_items (
  id uuid primary key default gen_random_uuid(),
  kit_id uuid not null references public.kits(id) on delete cascade,
  product_id uuid references public.products(id) on delete restrict,
  child_kit_id uuid references public.kits(id) on delete cascade,
  quantity integer not null check (quantity > 0),
  constraint kit_items_one_component check (num_nonnulls(product_id, child_kit_id) = 1)
);

alter table public.kit_items add column if not exists id uuid default gen_random_uuid();
alter table public.kit_items add column if not exists child_kit_id uuid references public.kits(id) on delete cascade;
alter table public.kit_items alter column id set default gen_random_uuid();
alter table public.kit_items drop constraint if exists kit_items_pkey;
alter table public.kit_items alter column product_id drop not null;
update public.kit_items set id = gen_random_uuid() where id is null;
alter table public.kit_items alter column id set not null;
alter table public.kit_items add constraint kit_items_pkey primary key (id);
alter table public.kit_items drop constraint if exists kit_items_one_component;
alter table public.kit_items add constraint kit_items_one_component
  check (num_nonnulls(product_id, child_kit_id) = 1);
create unique index if not exists kit_items_product_unique
  on public.kit_items (kit_id, product_id) where product_id is not null;
create unique index if not exists kit_items_child_kit_unique
  on public.kit_items (kit_id, child_kit_id) where child_kit_id is not null;

create table if not exists public.sales (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  sale_date timestamptz not null,
  customer text not null default 'Venda balcão',
  payment text not null,
  total numeric(12,2) not null check (total >= 0),
  items jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);

alter table public.sales add column if not exists subtotal numeric(12,2) not null default 0 check (subtotal >= 0);
alter table public.sales add column if not exists discount numeric(12,2) not null default 0 check (discount >= 0);
update public.sales set subtotal = total where subtotal = 0 and total > 0;

alter table public.products enable row level security;
alter table public.kits enable row level security;
alter table public.kit_items enable row level security;
alter table public.sales enable row level security;

drop policy if exists "products own data" on public.products;
create policy "products own data" on public.products
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "kits own data" on public.kits;
create policy "kits own data" on public.kits
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "kit_items own data" on public.kit_items;
create policy "kit_items own data" on public.kit_items
  for all using (
    exists (select 1 from public.kits k where k.id = kit_id and k.user_id = auth.uid())
  ) with check (
    exists (select 1 from public.kits k where k.id = kit_id and k.user_id = auth.uid())
    and (product_id is null or exists (
      select 1 from public.products p where p.id = product_id and p.user_id = auth.uid()
    ))
    and (child_kit_id is null or exists (
      select 1 from public.kits nested where nested.id = child_kit_id and nested.user_id = auth.uid()
    ))
  );

drop policy if exists "sales own data" on public.sales;
create policy "sales own data" on public.sales
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

grant usage on schema public to anon, authenticated;
grant all on table public.products, public.kits, public.kit_items, public.sales to authenticated;
revoke all on table public.products, public.kits, public.kit_items, public.sales from anon;

notify pgrst, 'reload schema';
