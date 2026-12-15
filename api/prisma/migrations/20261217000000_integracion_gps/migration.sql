-- AlterTable
ALTER TABLE "cabezales" ADD COLUMN     "gps_id" TEXT;

-- CreateTable
CREATE TABLE "integraciones_gps" (
    "id" SERIAL NOT NULL,
    "nombre" TEXT NOT NULL,
    "formato" TEXT NOT NULL,
    "mapeo" JSONB,
    "token_hash" TEXT NOT NULL,
    "token_final" TEXT NOT NULL,
    "sucursal_id" INTEGER,
    "activo" BOOLEAN NOT NULL DEFAULT true,
    "recibidas" INTEGER NOT NULL DEFAULT 0,
    "descartadas" INTEGER NOT NULL DEFAULT 0,
    "ultima_recepcion" TIMESTAMP(3),
    "ultimo_aviso" TEXT,
    "creado_por_id" INTEGER NOT NULL,
    "creado_en" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "integraciones_gps_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "cabezales_gps_id_key" ON "cabezales"("gps_id");

