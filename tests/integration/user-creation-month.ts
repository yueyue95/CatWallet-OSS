type UserCreationMonthDates = {
  activityDate: string;
  beforeCreationDate: string;
  openingDate: string;
  selectedMonth: string;
  selectedMonthStart: string;
};

export function deriveUserCreationMonthDates(
  createdAt: string,
): UserCreationMonthDates {
  const match = /^(\d{4})-(\d{2})-/.exec(createdAt);
  if (!match) {
    throw new Error("Synthetic user created_at must be an ISO timestamp");
  }

  const selectedMonth = `${match[1]}-${match[2]}`;
  const selectedMonthStart = `${selectedMonth}-01`;
  const beforeCreationMonth = new Date(`${selectedMonthStart}T00:00:00.000Z`);
  beforeCreationMonth.setUTCMonth(beforeCreationMonth.getUTCMonth() - 1);

  return {
    activityDate: `${selectedMonth}-02`,
    beforeCreationDate: beforeCreationMonth.toISOString().slice(0, 10),
    openingDate: selectedMonthStart,
    selectedMonth,
    selectedMonthStart,
  };
}
