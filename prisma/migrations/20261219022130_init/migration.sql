-- CreateTable
CREATE TABLE "Artist" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "nameKey" TEXT NOT NULL,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "Track" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "title" TEXT NOT NULL,
    "titleKey" TEXT NOT NULL,
    "artistName" TEXT NOT NULL,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "TrackArtist" (
    "trackId" TEXT NOT NULL,
    "artistId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,

    PRIMARY KEY ("trackId", "artistId"),
    CONSTRAINT "TrackArtist_trackId_fkey" FOREIGN KEY ("trackId") REFERENCES "Track" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "TrackArtist_artistId_fkey" FOREIGN KEY ("artistId") REFERENCES "Artist" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "TrackStat" (
    "trackId" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "totalStreams" REAL NOT NULL,
    "dailyStreams" REAL,

    PRIMARY KEY ("trackId", "date"),
    CONSTRAINT "TrackStat_trackId_fkey" FOREIGN KEY ("trackId") REFERENCES "Track" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "ArtistStat" (
    "artistId" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "totalStreams" REAL NOT NULL,
    "dailyStreams" REAL,
    "leadStreams" REAL,
    "soloStreams" REAL,
    "featureStreams" REAL,

    PRIMARY KEY ("artistId", "date"),
    CONSTRAINT "ArtistStat_artistId_fkey" FOREIGN KEY ("artistId") REFERENCES "Artist" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "ListenerStat" (
    "artistId" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "rank" INTEGER,
    "listeners" REAL NOT NULL,
    "dailyChange" REAL,
    "peakRank" INTEGER,
    "peakListeners" REAL,

    PRIMARY KEY ("artistId", "date"),
    CONSTRAINT "ListenerStat_artistId_fkey" FOREIGN KEY ("artistId") REFERENCES "Artist" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "ChartEntry" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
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
    "streams" REAL,
    "streamsChange" REAL,
    "sevenDay" REAL,
    "sevenDayChange" REAL,
    "totalStreams" REAL,
    CONSTRAINT "ChartEntry_trackId_fkey" FOREIGN KEY ("trackId") REFERENCES "Track" ("id") ON DELETE CASCADE ON UPDATE CASCADE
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
    "peakStreams" REAL,
    "totalStreams" REAL,

    PRIMARY KEY ("country", "chartType", "trackId"),
    CONSTRAINT "ChartTotal_trackId_fkey" FOREIGN KEY ("trackId") REFERENCES "Track" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "ScrapeRun" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "source" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "startedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" DATETIME,
    "status" TEXT NOT NULL,
    "dataDate" TEXT,
    "rows" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT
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
