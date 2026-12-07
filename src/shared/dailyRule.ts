export type DailyRule = {
  name: string;
  detail: string;
  scoreMult: number;
  pace: number;
};

export function getDailyRule(dateKey: string): DailyRule {
  const day = new Date(`${dateKey}T00:00:00Z`).getUTCDay();
  if (day === 1 || day === 2) {
    return {
      name: day === 1 ? 'Easy Monday' : 'Easy Tuesday',
      detail: 'Slower traffic. Same road for every player.',
      scoreMult: 1,
      pace: -0.1,
    };
  }
  if (day === 5) {
    return {
      name: 'Golden Friday',
      detail: 'Scores pay ×1.5. Same road for every player.',
      scoreMult: 1.5,
      pace: 0,
    };
  }
  if (day === 0) {
    return {
      name: 'Sunday Grand',
      detail: 'Faster traffic. Same road for every player.',
      scoreMult: 1,
      pace: 0.12,
    };
  }
  return {
    name: 'Daily Heat',
    detail: 'One shared 40-second road.',
    scoreMult: 1,
    pace: 0,
  };
}
