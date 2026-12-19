-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateTable
CREATE TABLE "Artist" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "nameKey" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Artist_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Track" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "titleKey" TEXT NOT NULL,
    "artistName" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Track_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TrackArtist" (
    "trackId" TEXT NOT NULL,
    "artistId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,

    CONSTRAINT "TrackArtist_pkey" PRIMARY KEY ("trackId","artistId")
);

-- CreateTable
CREATE TABLE "TrackStat" (
    "trackId" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "totalStreams" DOUBLE PRECISION NOT NULL,
    "dailyStreams" DOUBLE PRECISION,

    CONSTRAINT "TrackStat_pkey" PRIMARY KEY ("trackId","date")
);

-- CreateTable
CREATE TABLE "ArtistStat" (
    "artistId" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "totalStreams" DOUBLE PRECISION NOT NULL,
    "dailyStreams" DOUBLE PRECISION,
    "leadStreams" DOUBLE PRECISION,
    "soloStreams" DOUBLE PRECISION,
    "featureStreams" DOUBLE PRECISION,

    CONSTRAINT "ArtistStat_pkey" PRIMARY KEY ("artistId","date")
);

-- CreateTable
CREATE TABLE "ListenerStat" (
    "artistId" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "rank" INTEGER,
    "listeners" DOUBLE PRECISION NOT NULL,
    "dailyChange" DOUBLE PRECISION,
    "peakRank" INTEGER,
    "peakListeners" DOUBLE PRECISION,

    CONSTRAINT "ListenerStat_pkey" PRIMARY KEY ("artistId","date")
);

-- CreateTable
CREATE TABLE "ChartEntry" (
    "id" SERIAL NOT NULL,
    "country" TEXT NOT NULL,
    "chartType" TEXT NOT NULL,
    "chartDate" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "positionChange" TEXT,
    "trackId" TEXT NOT NULL,
    "artistName" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "chartRuns" INTEGER,
    "peak" INTEGER,
    "timesAtPeak" INTEGER,
    "streams" DOUBLE PRECISION,
    "streamsChange" DOUBLE PRECISION,
    "sevenDay" DOUBLE PRECISION,
    "sevenDayChange" DOUBLE PRECISION,
    "totalStreams" DOUBLE PRECISION,

    CONSTRAINT "ChartEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChartTotal" (
    "country" TEXT NOT NULL,
    "chartType" TEXT NOT NULL,
    "trackId" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "artistName" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "chartRuns" INTEGER,
    "top10Runs" INTEGER,
    "peak" INTEGER,
    "timesAtPeak" INTEGER,
    "peakStreams" DOUBLE PRECISION,
    "totalStreams" DOUBLE PRECISION,

    CONSTRAINT "ChartTotal_pkey" PRIMARY KEY ("country","chartType","trackId")
);

-- CreateTable
CREATE TABLE "ScrapeRun" (
    "id" SERIAL NOT NULL,
    "source" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),
    "status" TEXT NOT NULL,
    "dataDate" TEXT,
    "rows" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,

    CONSTRAINT "ScrapeRun_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Artist_nameKey_idx" ON "Artist"("nameKey");

-- CreateIndex
CREATE INDEX "Track_titleKey_idx" ON "Track"("titleKey");

-- CreateIndex
CREATE INDEX "TrackArtist_artistId_idx" ON "TrackArtist"("artistId");

-- CreateIndex
CREATE INDEX "TrackStat_date_idx" ON "TrackStat"("date");

-- CreateIndex
CREATE INDEX "ArtistStat_date_idx" ON "ArtistStat"("date");

-- CreateIndex
CREATE INDEX "ListenerStat_date_idx" ON "ListenerStat"("date");

-- CreateIndex
CREATE INDEX "ChartEntry_country_chartType_chartDate_position_idx" ON "ChartEntry"("country", "chartType", "chartDate", "position");

-- CreateIndex
CREATE INDEX "ChartEntry_trackId_idx" ON "ChartEntry"("trackId");

-- CreateIndex
CREATE UNIQUE INDEX "ChartEntry_country_chartType_chartDate_trackId_key" ON "ChartEntry"("country", "chartType", "chartDate", "trackId");

-- CreateIndex
CREATE INDEX "ChartTotal_country_chartType_chartRuns_idx" ON "ChartTotal"("country", "chartType", "chartRuns");

-- CreateIndex
CREATE INDEX "ScrapeRun_source_startedAt_idx" ON "ScrapeRun"("source", "startedAt");

-- AddForeignKey
ALTER TABLE "TrackArtist" ADD CONSTRAINT "TrackArtist_trackId_fkey" FOREIGN KEY ("trackId") REFERENCES "Track"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TrackArtist" ADD CONSTRAINT "TrackArtist_artistId_fkey" FOREIGN KEY ("artistId") REFERENCES "Artist"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TrackStat" ADD CONSTRAINT "TrackStat_trackId_fkey" FOREIGN KEY ("trackId") REFERENCES "Track"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ArtistStat" ADD CONSTRAINT "ArtistStat_artistId_fkey" FOREIGN KEY ("artistId") REFERENCES "Artist"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ListenerStat" ADD CONSTRAINT "ListenerStat_artistId_fkey" FOREIGN KEY ("artistId") REFERENCES "Artist"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChartEntry" ADD CONSTRAINT "ChartEntry_trackId_fkey" FOREIGN KEY ("trackId") REFERENCES "Track"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChartTotal" ADD CONSTRAINT "ChartTotal_trackId_fkey" FOREIGN KEY ("trackId") REFERENCES "Track"("id") ON DELETE CASCADE ON UPDATE CASCADE;

