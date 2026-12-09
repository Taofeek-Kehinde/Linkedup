export const STAGE_TIME_ZONE = "Africa/Lagos";
export const STAGE_WINDOW_MS = 60 * 60 * 1000;

const DAY_MS = 24 * 60 * 60 * 1000;
const WEEK_MS = 7 * DAY_MS;
const STAGE_DAY = 0;
const STAGE_HOUR = 15;

type ZonedParts = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
};

function getZonedParts(date: Date, timeZone: string): ZonedParts {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
    hourCycle: "h23",
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));

  return {
    year: Number(values.year),
    month: Number(values.month),
    day: Number(values.day),
    hour: Number(values.hour),
    minute: Number(values.minute),
    second: Number(values.second),
  };
}

function getTimeZoneOffset(timestamp: number, timeZone: string): number {
  const parts = getZonedParts(new Date(timestamp), timeZone);
  const localAsUtc = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
  );
  return localAsUtc - Math.floor(timestamp / 1000) * 1000;
}

function zonedDateTimeToTimestamp(
  year: number,
  month: number,
  day: number,
  hour: number,
  timeZone: string,
): number {
  const localAsUtc = Date.UTC(year, month - 1, day, hour);
  let timestamp = localAsUtc;

  for (let attempt = 0; attempt < 3; attempt += 1) {
    timestamp = localAsUtc - getTimeZoneOffset(timestamp, timeZone);
  }

  return timestamp;
}

export function getStageSchedule(now: Date) {
  const localNow = getZonedParts(now, STAGE_TIME_ZONE);
  const localMidnightAsUtc = Date.UTC(localNow.year, localNow.month - 1, localNow.day);
  const daysUntilSunday = (STAGE_DAY - new Date(localMidnightAsUtc).getUTCDay() + 7) % 7;
  let sundayAsUtc = localMidnightAsUtc + daysUntilSunday * DAY_MS;

  let scheduledStartAt = zonedDateTimeToTimestamp(
    new Date(sundayAsUtc).getUTCFullYear(),
    new Date(sundayAsUtc).getUTCMonth() + 1,
    new Date(sundayAsUtc).getUTCDate(),
    STAGE_HOUR,
    STAGE_TIME_ZONE,
  );

  if (scheduledStartAt + STAGE_WINDOW_MS <= now.getTime()) {
    sundayAsUtc += WEEK_MS;
    scheduledStartAt = zonedDateTimeToTimestamp(
      new Date(sundayAsUtc).getUTCFullYear(),
      new Date(sundayAsUtc).getUTCMonth() + 1,
      new Date(sundayAsUtc).getUTCDate(),
      STAGE_HOUR,
      STAGE_TIME_ZONE,
    );
  }

  const isWithinWindow =
    scheduledStartAt <= now.getTime() &&
    now.getTime() < scheduledStartAt + STAGE_WINDOW_MS;
  const activeStartAt = isWithinWindow ? scheduledStartAt : null;

  return {
    activeStartAt,
    activeEndAt: activeStartAt === null ? null : activeStartAt + STAGE_WINDOW_MS,
    nextStartAt: activeStartAt === null ? scheduledStartAt : scheduledStartAt + WEEK_MS,
    nextTransitionAt: activeStartAt === null
      ? scheduledStartAt
      : scheduledStartAt + STAGE_WINDOW_MS,
  };
}
