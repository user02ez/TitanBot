-- A database made by upstream commit c59378a: its own migration, then rows written by
-- its own code (pg_dump 15 --inserts). Used by upgrade.test.js. Do not edit by hand.
CREATE FUNCTION public.update_updated_at_column() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
    BEGIN
        NEW.updated_at = CURRENT_TIMESTAMP;
        RETURN NEW;
    END;
    $$;

CREATE TABLE public.afk_status (
    guild_id character varying(20) NOT NULL,
    user_id character varying(20) NOT NULL,
    reason text,
    status_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    expires_at timestamp without time zone
);

CREATE TABLE public.application_roles (
    guild_id character varying(20) NOT NULL,
    role_id character varying(20) NOT NULL,
    data jsonb DEFAULT '{}'::jsonb,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE public.birthdays (
    guild_id character varying(20) NOT NULL,
    user_id character varying(20) NOT NULL,
    month integer NOT NULL,
    day integer NOT NULL,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE public.cache_data (
    key character varying(255) NOT NULL,
    value jsonb NOT NULL,
    expires_at timestamp without time zone,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE public.economy (
    guild_id character varying(20) NOT NULL,
    user_id character varying(20) NOT NULL,
    balance bigint DEFAULT 0,
    bank bigint DEFAULT 0,
    data jsonb DEFAULT '{}'::jsonb,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE public.giveaways (
    id integer NOT NULL,
    guild_id character varying(20),
    message_id character varying(20) NOT NULL,
    data jsonb NOT NULL,
    ends_at timestamp without time zone,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);

CREATE SEQUENCE public.giveaways_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.giveaways_id_seq OWNED BY public.giveaways.id;

CREATE TABLE public.guild_users (
    guild_id character varying(20) NOT NULL,
    user_id character varying(20) NOT NULL,
    joined_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE public.guilds (
    id character varying(20) NOT NULL,
    config jsonb DEFAULT '{}'::jsonb,
    counters jsonb DEFAULT '[]'::jsonb,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE public.invite_tracking (
    guild_id character varying(20) NOT NULL,
    inviter_id character varying(20),
    invite_code character varying(20) NOT NULL,
    uses integer DEFAULT 0,
    data jsonb DEFAULT '{}'::jsonb,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE public.leveling_configs (
    guild_id character varying(20) NOT NULL,
    config jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE public.schema_migrations (
    version integer NOT NULL,
    label character varying(255) NOT NULL,
    applied_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE public.temp_data (
    key character varying(255) NOT NULL,
    value jsonb NOT NULL,
    expires_at timestamp without time zone,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE public.ticket_data (
    guild_id character varying(20),
    channel_id character varying(20) NOT NULL,
    data jsonb NOT NULL,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    expires_at timestamp without time zone
);

CREATE TABLE public.user_levels (
    guild_id character varying(20) NOT NULL,
    user_id character varying(20) NOT NULL,
    xp bigint DEFAULT 0,
    level integer DEFAULT 0,
    total_xp bigint DEFAULT 0,
    last_message timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    rank integer DEFAULT 0,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE public.users (
    id character varying(20) NOT NULL,
    username character varying(100),
    discriminator character varying(10),
    avatar character varying(100),
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE public.verification_audit (
    id integer NOT NULL,
    guild_id character varying(20) NOT NULL,
    user_id character varying(20) NOT NULL,
    action character varying(50) NOT NULL,
    source character varying(50),
    moderator_id character varying(20),
    metadata jsonb DEFAULT '{}'::jsonb,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);

CREATE SEQUENCE public.verification_audit_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.verification_audit_id_seq OWNED BY public.verification_audit.id;

CREATE TABLE public.welcome_configs (
    guild_id character varying(20) NOT NULL,
    config jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);

ALTER TABLE ONLY public.giveaways ALTER COLUMN id SET DEFAULT nextval('public.giveaways_id_seq'::regclass);

ALTER TABLE ONLY public.verification_audit ALTER COLUMN id SET DEFAULT nextval('public.verification_audit_id_seq'::regclass);

INSERT INTO public.afk_status VALUES ('200000000000000900', '300000000000000900', 'lunch', '2026-12-26 22:35:55.184785', NULL);

INSERT INTO public.guilds VALUES ('200000000000000900', '{"prefix": "?"}', '[]', '2026-12-26 22:35:55.177097', '2026-12-26 22:35:55.177097');

INSERT INTO public.schema_migrations VALUES (1, 'baseline-v1', '2026-12-26 22:34:58.663676');

INSERT INTO public.temp_data VALUES ('__meta:key_migration:v1', '{"errors": 0, "skipped": 0, "migrated": 0, "completedAt": "2026-12-26T22:35:55.172Z"}', NULL, '2026-12-26 22:35:55.174362');
INSERT INTO public.temp_data VALUES ('guild:200000000000000900:warnings:300000000000000900', '[{"id": 1, "reason": "spam", "timestamp": 1766700000000, "moderatorId": "300000000000000901"}]', NULL, '2026-12-26 22:35:55.189415');
INSERT INTO public.temp_data VALUES ('guild:200000000000000900:usernotes:300000000000000900', '[{"note": "staff only"}]', NULL, '2026-12-26 22:35:55.190166');

INSERT INTO public.user_levels VALUES ('200000000000000900', '300000000000000900', 40, 7, 900, '2025-12-25 15:00:00', 0, '2026-12-26 22:35:55.181104', '2026-12-26 22:35:55.181104');

INSERT INTO public.users VALUES ('300000000000000900', NULL, NULL, NULL, '2026-12-26 22:35:55.179701', '2026-12-26 22:35:55.179701');

INSERT INTO public.welcome_configs VALUES ('200000000000000900', '{"enabled": true, "channelId": "400000000000000900"}', '2026-12-26 22:35:55.188212', '2026-12-26 22:35:55.188212');

SELECT pg_catalog.setval('public.giveaways_id_seq', 1, false);

SELECT pg_catalog.setval('public.verification_audit_id_seq', 1, false);

ALTER TABLE ONLY public.afk_status
    ADD CONSTRAINT afk_status_pkey PRIMARY KEY (guild_id, user_id);

ALTER TABLE ONLY public.application_roles
    ADD CONSTRAINT application_roles_pkey PRIMARY KEY (guild_id, role_id);

ALTER TABLE ONLY public.birthdays
    ADD CONSTRAINT birthdays_pkey PRIMARY KEY (guild_id, user_id);

ALTER TABLE ONLY public.cache_data
    ADD CONSTRAINT cache_data_pkey PRIMARY KEY (key);

ALTER TABLE ONLY public.economy
    ADD CONSTRAINT economy_pkey PRIMARY KEY (guild_id, user_id);

ALTER TABLE ONLY public.giveaways
    ADD CONSTRAINT giveaways_guild_id_message_id_key UNIQUE (guild_id, message_id);

ALTER TABLE ONLY public.giveaways
    ADD CONSTRAINT giveaways_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.guild_users
    ADD CONSTRAINT guild_users_pkey PRIMARY KEY (guild_id, user_id);

ALTER TABLE ONLY public.guilds
    ADD CONSTRAINT guilds_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.invite_tracking
    ADD CONSTRAINT invite_tracking_pkey PRIMARY KEY (guild_id, invite_code);

ALTER TABLE ONLY public.leveling_configs
    ADD CONSTRAINT leveling_configs_pkey PRIMARY KEY (guild_id);

ALTER TABLE ONLY public.schema_migrations
    ADD CONSTRAINT schema_migrations_pkey PRIMARY KEY (version);

ALTER TABLE ONLY public.temp_data
    ADD CONSTRAINT temp_data_pkey PRIMARY KEY (key);

ALTER TABLE ONLY public.ticket_data
    ADD CONSTRAINT ticket_data_pkey PRIMARY KEY (channel_id);

ALTER TABLE ONLY public.user_levels
    ADD CONSTRAINT user_levels_pkey PRIMARY KEY (guild_id, user_id);

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.verification_audit
    ADD CONSTRAINT verification_audit_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.welcome_configs
    ADD CONSTRAINT welcome_configs_pkey PRIMARY KEY (guild_id);

CREATE INDEX idx_afk_status_expires_at ON public.afk_status USING btree (expires_at);

CREATE INDEX idx_afk_status_guild_id ON public.afk_status USING btree (guild_id);

CREATE INDEX idx_birthdays_guild_id ON public.birthdays USING btree (guild_id);

CREATE INDEX idx_birthdays_month_day ON public.birthdays USING btree (month, day);

CREATE INDEX idx_cache_data_expires_at ON public.cache_data USING btree (expires_at);

CREATE INDEX idx_economy_guild_id ON public.economy USING btree (guild_id);

CREATE INDEX idx_giveaways_ends_at ON public.giveaways USING btree (ends_at);

CREATE INDEX idx_giveaways_guild_id ON public.giveaways USING btree (guild_id);

CREATE INDEX idx_guild_users_guild_id ON public.guild_users USING btree (guild_id);

CREATE INDEX idx_guild_users_user_id ON public.guild_users USING btree (user_id);

CREATE INDEX idx_temp_data_expires_at ON public.temp_data USING btree (expires_at);

CREATE INDEX idx_tickets_expires_at ON public.ticket_data USING btree (expires_at);

CREATE INDEX idx_tickets_guild_id ON public.ticket_data USING btree (guild_id);

CREATE INDEX idx_user_levels_guild_id ON public.user_levels USING btree (guild_id);

CREATE INDEX idx_user_levels_xp ON public.user_levels USING btree (xp);

CREATE INDEX idx_verification_audit_created_at ON public.verification_audit USING btree (created_at);

CREATE INDEX idx_verification_audit_guild_id ON public.verification_audit USING btree (guild_id);

CREATE INDEX idx_verification_audit_user_id ON public.verification_audit USING btree (user_id);

CREATE TRIGGER update_afk_status_updated_at BEFORE UPDATE ON public.afk_status FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TRIGGER update_application_roles_updated_at BEFORE UPDATE ON public.application_roles FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TRIGGER update_birthdays_updated_at BEFORE UPDATE ON public.birthdays FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TRIGGER update_economy_updated_at BEFORE UPDATE ON public.economy FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TRIGGER update_giveaways_updated_at BEFORE UPDATE ON public.giveaways FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TRIGGER update_guild_users_updated_at BEFORE UPDATE ON public.guild_users FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TRIGGER update_guilds_updated_at BEFORE UPDATE ON public.guilds FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TRIGGER update_invite_tracking_updated_at BEFORE UPDATE ON public.invite_tracking FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TRIGGER update_leveling_configs_updated_at BEFORE UPDATE ON public.leveling_configs FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TRIGGER update_tickets_updated_at BEFORE UPDATE ON public.ticket_data FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TRIGGER update_user_levels_updated_at BEFORE UPDATE ON public.user_levels FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TRIGGER update_users_updated_at BEFORE UPDATE ON public.users FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TRIGGER update_welcome_configs_updated_at BEFORE UPDATE ON public.welcome_configs FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

ALTER TABLE ONLY public.afk_status
    ADD CONSTRAINT afk_status_guild_id_fkey FOREIGN KEY (guild_id) REFERENCES public.guilds(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.afk_status
    ADD CONSTRAINT afk_status_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.application_roles
    ADD CONSTRAINT application_roles_guild_id_fkey FOREIGN KEY (guild_id) REFERENCES public.guilds(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.birthdays
    ADD CONSTRAINT birthdays_guild_id_fkey FOREIGN KEY (guild_id) REFERENCES public.guilds(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.birthdays
    ADD CONSTRAINT birthdays_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.economy
    ADD CONSTRAINT economy_guild_id_fkey FOREIGN KEY (guild_id) REFERENCES public.guilds(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.economy
    ADD CONSTRAINT economy_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.giveaways
    ADD CONSTRAINT giveaways_guild_id_fkey FOREIGN KEY (guild_id) REFERENCES public.guilds(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.guild_users
    ADD CONSTRAINT guild_users_guild_id_fkey FOREIGN KEY (guild_id) REFERENCES public.guilds(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.guild_users
    ADD CONSTRAINT guild_users_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.invite_tracking
    ADD CONSTRAINT invite_tracking_guild_id_fkey FOREIGN KEY (guild_id) REFERENCES public.guilds(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.leveling_configs
    ADD CONSTRAINT leveling_configs_guild_id_fkey FOREIGN KEY (guild_id) REFERENCES public.guilds(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.ticket_data
    ADD CONSTRAINT ticket_data_guild_id_fkey FOREIGN KEY (guild_id) REFERENCES public.guilds(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.user_levels
    ADD CONSTRAINT user_levels_guild_id_fkey FOREIGN KEY (guild_id) REFERENCES public.guilds(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.user_levels
    ADD CONSTRAINT user_levels_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.welcome_configs
    ADD CONSTRAINT welcome_configs_guild_id_fkey FOREIGN KEY (guild_id) REFERENCES public.guilds(id) ON DELETE CASCADE;
