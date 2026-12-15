-- CreateEnum
CREATE TYPE "FuenteGps" AS ENUM ('GPS', 'APP', 'MANUAL');

-- CreateTable
CREATE TABLE "posiciones_gps" (
    "id" SERIAL NOT NULL,
    "cabezal_id" INTEGER NOT NULL,
    "viaje_id" INTEGER,
    "fecha" TIMESTAMP(3) NOT NULL,
    "latitud" DECIMAL(9,6) NOT NULL,
    "longitud" DECIMAL(9,6) NOT NULL,
    "velocidad" DECIMAL(6,1),
    "rumbo" INTEGER,
    "odometro" DECIMAL(12,1),
    "motor_encendido" BOOLEAN,
    "fuente" "FuenteGps" NOT NULL DEFAULT 'GPS',
    "recibido_en" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "posiciones_gps_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "posiciones_gps_fecha_idx" ON "posiciones_gps"("fecha");

-- CreateIndex
CREATE UNIQUE INDEX "posiciones_gps_cabezal_id_fecha_key" ON "posiciones_gps"("cabezal_id", "fecha");

-- AddForeignKey
ALTER TABLE "posiciones_gps" ADD CONSTRAINT "posiciones_gps_cabezal_id_fkey" FOREIGN KEY ("cabezal_id") REFERENCES "cabezales"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "posiciones_gps" ADD CONSTRAINT "posiciones_gps_viaje_id_fkey" FOREIGN KEY ("viaje_id") REFERENCES "viajes"("id") ON DELETE SET NULL ON UPDATE CASCADE;

