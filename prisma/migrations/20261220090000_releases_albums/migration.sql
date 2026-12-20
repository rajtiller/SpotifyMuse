-- CreateTable
CREATE TABLE "SongRelease" (
    "trackId" TEXT NOT NULL,
    "yearFrom" INTEGER NOT NULL,
    "yearTo" INTEGER NOT NULL,
    "date" TEXT NOT NULL,
    "totalStreams" DOUBLE PRECISION NOT NULL,
    "dailyStreams" DOUBLE PRECISION,

    CONSTRAINT "SongRelease_pkey" PRIMARY KEY ("trackId")
);

-- CreateTable
CREATE TABLE "Album" (
    "id" TEXT NOT NULL,
    "rank" INTEGER NOT NULL,
    "artistId" TEXT,
    "artistName" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "totalStreams" DOUBLE PRECISION NOT NULL,
    "dailyStreams" DOUBLE PRECISION,

    CONSTRAINT "Album_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SongRelease_yearFrom_yearTo_idx" ON "SongRelease"("yearFrom", "yearTo");

-- CreateIndex
CREATE INDEX "SongRelease_totalStreams_idx" ON "SongRelease"("totalStreams");

-- CreateIndex
CREATE INDEX "Album_artistId_idx" ON "Album"("artistId");

-- AddForeignKey
ALTER TABLE "SongRelease" ADD CONSTRAINT "SongRelease_trackId_fkey" FOREIGN KEY ("trackId") REFERENCES "Track"("id") ON DELETE CASCADE ON UPDATE CASCADE;

