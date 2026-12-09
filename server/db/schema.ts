import { sql } from './client.ts'

export async function migrate() {
  await sql.unsafe(`
    create table if not exists users (
      id serial primary key,
      username text not null unique,
      password_hash text not null,
      created_at timestamptz not null default now()
    );
    create table if not exists sessions (
      token_hash text primary key,
      user_id int not null references users(id) on delete cascade,
      expires_at timestamptz not null
    );
    create index if not exists sessions_user_idx on sessions(user_id);
    create table if not exists pets (
      id serial primary key,
      user_id int not null unique references users(id) on delete cascade,
      name text,
      belly real not null default 70,
      battery real not null default 70,
      mood real not null default 70,
      stats_at timestamptz not null default now(),
      hatched_at timestamptz,
      created_at timestamptz not null default now()
    );
    create table if not exists meals (
      id serial primary key,
      pet_id int not null references pets(id) on delete cascade,
      item text not null,
      category text not null,
      color text not null,
      verdict text not null check (verdict in ('yum','yuck')),
      created_at timestamptz not null default now()
    );
    create index if not exists meals_pet_idx on meals(pet_id, created_at);
    create table if not exists care_events (
      id serial primary key,
      pet_id int not null references pets(id) on delete cascade,
      action text not null,
      created_at timestamptz not null default now()
    );
    create index if not exists care_pet_idx on care_events(pet_id, created_at);
    create table if not exists chat_messages (
      id serial primary key,
      pet_id int not null references pets(id) on delete cascade,
      role text not null check (role in ('user','pet')),
      text text not null,
      created_at timestamptz not null default now()
    );
    create index if not exists chat_pet_idx on chat_messages(pet_id, created_at);
    alter table pets add column if not exists species text not null default 'sprocket'
      check (species in ('sprocket','puff','pip'));
    alter table pets add column if not exists about text;
  `)
}
