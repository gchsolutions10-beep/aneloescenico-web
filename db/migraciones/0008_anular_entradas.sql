ALTER TABLE "entradas" ADD COLUMN "anulada_el" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "entradas" ADD COLUMN "motivo_anulacion" text DEFAULT '' NOT NULL;