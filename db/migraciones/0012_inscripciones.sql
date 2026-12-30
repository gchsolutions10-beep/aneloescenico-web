ALTER TABLE "estudiantes" ADD COLUMN "periodo_inscripcion" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "niveles" ADD COLUMN "edad_min" integer;--> statement-breakpoint
ALTER TABLE "niveles" ADD COLUMN "edad_max" integer;