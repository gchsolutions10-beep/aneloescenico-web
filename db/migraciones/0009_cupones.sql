CREATE TABLE "cupones" (
	"id" serial PRIMARY KEY NOT NULL,
	"codigo" text NOT NULL,
	"funcion_id" integer NOT NULL,
	"cantidad" integer NOT NULL,
	"etiqueta" text DEFAULT '' NOT NULL,
	"anulado_el" timestamp with time zone,
	"creado_el" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cupones_codigo_unique" UNIQUE("codigo")
);
--> statement-breakpoint
ALTER TABLE "funciones" ADD COLUMN "solo_cupon" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "ordenes" ADD COLUMN "cupon_id" integer;--> statement-breakpoint
ALTER TABLE "cupones" ADD CONSTRAINT "cupones_funcion_id_funciones_id_fk" FOREIGN KEY ("funcion_id") REFERENCES "public"."funciones"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "cupones_funcion_idx" ON "cupones" USING btree ("funcion_id");--> statement-breakpoint
ALTER TABLE "ordenes" ADD CONSTRAINT "ordenes_cupon_id_cupones_id_fk" FOREIGN KEY ("cupon_id") REFERENCES "public"."cupones"("id") ON DELETE set null ON UPDATE no action;