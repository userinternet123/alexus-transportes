-- CreateEnum
CREATE TYPE "TipoIncidente" AS ENUM ('ACCIDENTE', 'MULTA', 'ROBO', 'DANO_CARGA', 'DANO_UNIDAD', 'DANO_TERCEROS', 'OTRO');

-- CreateEnum
CREATE TYPE "EstadoIncidente" AS ENUM ('ABIERTO', 'EN_TRAMITE', 'CERRADO', 'ANULADO');

-- CreateEnum
CREATE TYPE "ResponsableIncidente" AS ENUM ('POR_DETERMINAR', 'PILOTO', 'EMPRESA', 'TERCERO');

-- CreateEnum
CREATE TYPE "EstadoReclamo" AS ENUM ('NO_APLICA', 'EN_TRAMITE', 'APROBADO', 'RECHAZADO', 'PAGADO');

-- AlterTable
ALTER TABLE "evidencias" ADD COLUMN     "incidente_id" INTEGER;

-- CreateTable
CREATE TABLE "incidentes" (
    "id" SERIAL NOT NULL,
    "numero" TEXT NOT NULL,
    "sucursal_id" INTEGER NOT NULL,
    "tipo" "TipoIncidente" NOT NULL,
    "estado" "EstadoIncidente" NOT NULL DEFAULT 'ABIERTO',
    "gravedad" TEXT NOT NULL DEFAULT 'LEVE',
    "fecha" TIMESTAMP(3) NOT NULL,
    "lugar" TEXT,
    "latitud" DECIMAL(9,6),
    "longitud" DECIMAL(9,6),
    "descripcion" TEXT NOT NULL,
    "cabezal_id" INTEGER,
    "remolque_id" INTEGER,
    "piloto_id" INTEGER,
    "viaje_id" INTEGER,
    "caso_id" INTEGER,
    "orden_trabajo_id" INTEGER,
    "responsable" "ResponsableIncidente" NOT NULL DEFAULT 'POR_DETERMINAR',
    "autoridad" TEXT,
    "boleta" TEXT,
    "monto_multa" DECIMAL(14,2),
    "fecha_limite_pago" DATE,
    "pagada_en" DATE,
    "pagada_por" TEXT,
    "costo_viaje_id" INTEGER,
    "costo_danos" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "aseguradora" TEXT,
    "numero_reclamo" TEXT,
    "deducible" DECIMAL(14,2),
    "estado_reclamo" "EstadoReclamo" NOT NULL DEFAULT 'NO_APLICA',
    "monto_recuperado" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "descuento_piloto" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "descuento_aplicado_en" DATE,
    "costo_neto" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "resolucion" TEXT,
    "motivo_anulacion" TEXT,
    "cerrado_en" TIMESTAMP(3),
    "creado_por_id" INTEGER NOT NULL,
    "creado_en" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actualizado_en" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "incidentes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "incidentes_notas" (
    "id" SERIAL NOT NULL,
    "incidente_id" INTEGER NOT NULL,
    "usuario_id" INTEGER NOT NULL,
    "texto" TEXT NOT NULL,
    "cambio" TEXT,
    "creado_en" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "incidentes_notas_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "incidentes_numero_key" ON "incidentes"("numero");

-- CreateIndex
CREATE UNIQUE INDEX "incidentes_caso_id_key" ON "incidentes"("caso_id");

-- CreateIndex
CREATE UNIQUE INDEX "incidentes_costo_viaje_id_key" ON "incidentes"("costo_viaje_id");

-- CreateIndex
CREATE INDEX "incidentes_sucursal_id_estado_idx" ON "incidentes"("sucursal_id", "estado");

-- CreateIndex
CREATE INDEX "incidentes_fecha_idx" ON "incidentes"("fecha");

-- CreateIndex
CREATE INDEX "incidentes_piloto_id_idx" ON "incidentes"("piloto_id");

-- CreateIndex
CREATE INDEX "incidentes_cabezal_id_idx" ON "incidentes"("cabezal_id");

-- CreateIndex
CREATE INDEX "incidentes_tipo_pagada_en_idx" ON "incidentes"("tipo", "pagada_en");

-- CreateIndex
CREATE INDEX "incidentes_notas_incidente_id_idx" ON "incidentes_notas"("incidente_id");

-- CreateIndex
CREATE INDEX "evidencias_incidente_id_idx" ON "evidencias"("incidente_id");

-- AddForeignKey
ALTER TABLE "evidencias" ADD CONSTRAINT "evidencias_incidente_id_fkey" FOREIGN KEY ("incidente_id") REFERENCES "incidentes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incidentes" ADD CONSTRAINT "incidentes_sucursal_id_fkey" FOREIGN KEY ("sucursal_id") REFERENCES "sucursales"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incidentes" ADD CONSTRAINT "incidentes_cabezal_id_fkey" FOREIGN KEY ("cabezal_id") REFERENCES "cabezales"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incidentes" ADD CONSTRAINT "incidentes_remolque_id_fkey" FOREIGN KEY ("remolque_id") REFERENCES "remolques"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incidentes" ADD CONSTRAINT "incidentes_piloto_id_fkey" FOREIGN KEY ("piloto_id") REFERENCES "pilotos"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incidentes" ADD CONSTRAINT "incidentes_viaje_id_fkey" FOREIGN KEY ("viaje_id") REFERENCES "viajes"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incidentes" ADD CONSTRAINT "incidentes_caso_id_fkey" FOREIGN KEY ("caso_id") REFERENCES "casos"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incidentes" ADD CONSTRAINT "incidentes_orden_trabajo_id_fkey" FOREIGN KEY ("orden_trabajo_id") REFERENCES "ordenes_trabajo"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incidentes" ADD CONSTRAINT "incidentes_costo_viaje_id_fkey" FOREIGN KEY ("costo_viaje_id") REFERENCES "costos_viaje"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incidentes" ADD CONSTRAINT "incidentes_creado_por_id_fkey" FOREIGN KEY ("creado_por_id") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incidentes_notas" ADD CONSTRAINT "incidentes_notas_incidente_id_fkey" FOREIGN KEY ("incidente_id") REFERENCES "incidentes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incidentes_notas" ADD CONSTRAINT "incidentes_notas_usuario_id_fkey" FOREIGN KEY ("usuario_id") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

