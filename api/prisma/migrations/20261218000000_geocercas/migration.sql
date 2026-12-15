-- CreateEnum
CREATE TYPE "TipoGeocerca" AS ENUM ('CLIENTE', 'PREDIO', 'PUERTO', 'ADUANA', 'TALLER', 'GASOLINERA', 'ZONA_RIESGO', 'OTRO');

-- CreateTable
CREATE TABLE "geocercas" (
    "id" SERIAL NOT NULL,
    "sucursal_id" INTEGER NOT NULL,
    "nombre" TEXT NOT NULL,
    "tipo" "TipoGeocerca" NOT NULL DEFAULT 'OTRO',
    "tercero_id" INTEGER,
    "latitud" DECIMAL(9,6) NOT NULL,
    "longitud" DECIMAL(9,6) NOT NULL,
    "radio_m" INTEGER NOT NULL,
    "activo" BOOLEAN NOT NULL DEFAULT true,
    "creado_por_id" INTEGER NOT NULL,
    "creado_en" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "geocercas_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "geocercas_sucursal_id_activo_idx" ON "geocercas"("sucursal_id", "activo");

