CREATE TABLE "abonos" (
	"id" serial PRIMARY KEY NOT NULL,
	"reporte_id" integer NOT NULL,
	"cargo_id" integer NOT NULL,
	"monto_usd" numeric(10, 2) NOT NULL,
	"creado_el" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "cargos" ADD COLUMN "perdonado_usd" numeric(10, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "cargos" ADD COLUMN "perdon_nota" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "cargos" ADD COLUMN "perdonado_por" integer;--> statement-breakpoint
ALTER TABLE "cargos" ADD COLUMN "perdonado_el" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "reportes_pago" ADD COLUMN "monto_reportado_usd" numeric(10, 2);--> statement-breakpoint
ALTER TABLE "abonos" ADD CONSTRAINT "abonos_reporte_id_reportes_pago_id_fk" FOREIGN KEY ("reporte_id") REFERENCES "public"."reportes_pago"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "abonos" ADD CONSTRAINT "abonos_cargo_id_cargos_id_fk" FOREIGN KEY ("cargo_id") REFERENCES "public"."cargos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "abonos_cargo_idx" ON "abonos" USING btree ("cargo_id");--> statement-breakpoint
CREATE INDEX "abonos_reporte_idx" ON "abonos" USING btree ("reporte_id");--> statement-breakpoint
ALTER TABLE "cargos" ADD CONSTRAINT "cargos_perdonado_por_usuarios_id_fk" FOREIGN KEY ("perdonado_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
-- Cada cargo que ya estaba pagado recibe su abono, por el monto del cargo, con la fecha en que se confirmó.
INSERT INTO "abonos" ("reporte_id", "cargo_id", "monto_usd", "creado_el")
SELECT c."reporte_id", c."id", c."monto_usd", coalesce(r."confirmado_el", now())
FROM "cargos" c JOIN "reportes_pago" r ON r."id" = c."reporte_id"
WHERE c."estado" = 'pagado' AND r."estado" = 'confirmado' AND c."monto_usd" > 0;
