import type { AppSettings, GenerationRecord } from "./types";

function dayKey(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function monthKey(date: Date): string {
  return dayKey(date).slice(0, 7);
}

export function summarizeUsage(generations: GenerationRecord[], settings: AppSettings, now = new Date()) {
  const completed = generations.filter((item) => item.status === "completed");
  const failed = generations.filter((item) => item.status === "failed");
  const today = dayKey(now);
  const month = monthKey(now);

  let totalCostUsd = 0;
  let totalImages = 0;
  let totalTokens = 0;
  let todayCostUsd = 0;
  let monthCostUsd = 0;

  const last14: { date: string; costUsd: number; images: number }[] = [];
  for (let offset = 13; offset >= 0; offset -= 1) {
    const date = new Date(now);
    date.setDate(now.getDate() - offset);
    last14.push({ date: dayKey(date), costUsd: 0, images: 0 });
  }
  const seriesByDay = new Map(last14.map((entry) => [entry.date, entry]));

  for (const item of completed) {
    const cost = Number(item.costUsd ?? 0);
    totalCostUsd += cost;
    totalImages += item.generatedImageUrls.length;
    totalTokens += Number(item.usage?.totalTokens ?? 0);
    const created = new Date(item.createdAt);
    if (dayKey(created) === today) todayCostUsd += cost;
    if (monthKey(created) === month) monthCostUsd += cost;
    const day = seriesByDay.get(dayKey(created));
    if (day) {
      day.costUsd += cost;
      day.images += item.generatedImageUrls.length;
    }
  }

  return {
    totals: {
      generations: completed.length,
      failed: failed.length,
      images: totalImages,
      costUsd: Number(totalCostUsd.toFixed(6)),
      costInr: Number((totalCostUsd * settings.usdToInr).toFixed(4)),
      tokens: totalTokens,
      averageCostUsd: totalImages > 0 ? Number((totalCostUsd / totalImages).toFixed(6)) : 0,
      averageCostInr: totalImages > 0 ? Number(((totalCostUsd / totalImages) * settings.usdToInr).toFixed(4)) : 0,
    },
    today: {
      date: today,
      costUsd: Number(todayCostUsd.toFixed(6)),
      limitUsd: settings.dailyLimitUsd,
      remainingUsd: Number(Math.max(0, settings.dailyLimitUsd - todayCostUsd).toFixed(6)),
    },
    month: {
      month,
      costUsd: Number(monthCostUsd.toFixed(6)),
      limitUsd: settings.monthlyLimitUsd,
      remainingUsd: Number(Math.max(0, settings.monthlyLimitUsd - monthCostUsd).toFixed(6)),
    },
    series: last14.map((entry) => ({
      ...entry,
      costUsd: Number(entry.costUsd.toFixed(6)),
    })),
    limits: {
      dailyLimitUsd: settings.dailyLimitUsd,
      monthlyLimitUsd: settings.monthlyLimitUsd,
    },
    usdToInr: settings.usdToInr,
  };
}

export type UsageSummary = ReturnType<typeof summarizeUsage>;
