-- CreateTable
CREATE TABLE "YearlyStreams" (
    "trackId" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "startDate" TEXT NOT NULL,
    "startTotal" DOUBLE PRECISION NOT NULL,
    "endDate" TEXT NOT NULL,
    "endTotal" DOUBLE PRECISION NOT NULL,
    "streams" DOUBLE PRECISION NOT NULL,
    "fromRelease" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "YearlyStreams_pkey" PRIMARY KEY ("trackId","year")
);

-- CreateIndex
CREATE INDEX "YearlyStreams_year_streams_idx" ON "YearlyStreams"("year", "streams");

-- AddForeignKey
ALTER TABLE "YearlyStreams" ADD CONSTRAINT "YearlyStreams_trackId_fkey" FOREIGN KEY ("trackId") REFERENCES "Track"("id") ON DELETE CASCADE ON UPDATE CASCADE;

