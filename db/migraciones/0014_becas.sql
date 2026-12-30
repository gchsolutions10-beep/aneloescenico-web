ALTER TABLE "cargos" ADD COLUMN "beca_usd" numeric(10, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "cargos" ADD COLUMN "beca_en_monto" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "estudiantes" ADD COLUMN "beca_desde" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "estudiantes" ADD COLUMN "beca_hasta" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "estudiantes" ADD COLUMN "beca_mensualidad" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "estudiantes" ADD COLUMN "beca_inscripcion" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "estudiantes" ADD COLUMN "beca_nota" text DEFAULT '' NOT NULL;--> statement-breakpoint
-- Las mensualidades de quien ya tenía beca se crearon rebajadas: se marcan para no rebajarlas otra vez. Ningún monto cambia.
UPDATE "cargos" SET "beca_en_monto" = true FROM "estudiantes" e
WHERE e."id" = "cargos"."estudiante_id" AND e."beca_pct" > 0 AND "cargos"."tipo" = 'mensualidad';
