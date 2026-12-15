-- AlterTable
ALTER TABLE "llantas" ADD COLUMN     "profundidad_inicial_mm" DECIMAL(5,2);

-- AlterTable
ALTER TABLE "montajes_llanta" ADD COLUMN     "destino_retiro" TEXT,
ADD COLUMN     "vida" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "reencauches_llanta" (
    "id" SERIAL NOT NULL,
    "llanta_id" INTEGER NOT NULL,
    "vida" INTEGER NOT NULL,
    "proveedor_id" INTEGER,
    "fecha_envio" DATE NOT NULL,
    "fecha_regreso" DATE,
    "resultado" TEXT NOT NULL DEFAULT 'ENVIADA',
    "costo" DECIMAL(14,2),
    "profundidad_mm" DECIMAL(5,2),
    "documento" TEXT,
    "notas" TEXT,
    "creado_en" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "reencauches_llanta_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mediciones_llanta" (
    "id" SERIAL NOT NULL,
    "llanta_id" INTEGER NOT NULL,
    "montaje_id" INTEGER,
    "fecha" DATE NOT NULL,
    "km" DECIMAL(12,1),
    "profundidad_mm" DECIMAL(5,2) NOT NULL,
    "presion_psi" INTEGER,
    "usuario_id" INTEGER NOT NULL,
    "creado_en" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "mediciones_llanta_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "reencauches_llanta_llanta_id_idx" ON "reencauches_llanta"("llanta_id");

-- CreateIndex
CREATE INDEX "reencauches_llanta_resultado_idx" ON "reencauches_llanta"("resultado");

-- CreateIndex
CREATE INDEX "mediciones_llanta_llanta_id_fecha_idx" ON "mediciones_llanta"("llanta_id", "fecha");

-- AddForeignKey
ALTER TABLE "reencauches_llanta" ADD CONSTRAINT "reencauches_llanta_llanta_id_fkey" FOREIGN KEY ("llanta_id") REFERENCES "llantas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reencauches_llanta" ADD CONSTRAINT "reencauches_llanta_proveedor_id_fkey" FOREIGN KEY ("proveedor_id") REFERENCES "terceros"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mediciones_llanta" ADD CONSTRAINT "mediciones_llanta_llanta_id_fkey" FOREIGN KEY ("llanta_id") REFERENCES "llantas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mediciones_llanta" ADD CONSTRAINT "mediciones_llanta_montaje_id_fkey" FOREIGN KEY ("montaje_id") REFERENCES "montajes_llanta"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mediciones_llanta" ADD CONSTRAINT "mediciones_llanta_usuario_id_fkey" FOREIGN KEY ("usuario_id") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

