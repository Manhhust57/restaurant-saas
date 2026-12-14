const WEEKDAYS = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'] as const;

export type ParsedEspTime = {
    hour: number;
    minute: number;
    second: number;
    weekday: string;
    day: number;
    month: number;
    year: number;
};

export function pad(value: number) {
    return String(value).padStart(2, '0');
}

export function parseEspTime(raw: unknown): ParsedEspTime | null {
    const cleaned = String(raw ?? '')
        .trim()
        .replace(/\s+/g, ' ');
    const match = /^(\d{2}):(\d{2}):(\d{2}) (\S+) (\d{2})\/(\d{2})\/(\d{4})$/.exec(cleaned);
    if (!match) return null;

    const hour = Number(match[1]);
    const minute = Number(match[2]);
    const second = Number(match[3]);
    const day = Number(match[5]);
    const month = Number(match[6]);
    const year = Number(match[7]);
    if (hour > 23 || minute > 59 || second > 59 || month < 1 || month > 12 || day < 1 || day > 31) {
        return null;
    }

    return {
        hour,
        minute,
        second,
        weekday: match[4],
        day,
        month,
        year,
    };
}

export function addSeconds(parsed: ParsedEspTime, extraSeconds: number): ParsedEspTime {
    const dt = new Date(
        parsed.year,
        parsed.month - 1,
        parsed.day,
        parsed.hour,
        parsed.minute,
        parsed.second + extraSeconds,
    );
    return {
        hour: dt.getHours(),
        minute: dt.getMinutes(),
        second: dt.getSeconds(),
        weekday: WEEKDAYS[dt.getDay()],
        day: dt.getDate(),
        month: dt.getMonth() + 1,
        year: dt.getFullYear(),
    };
}

export function formatTime(parsed: Pick<ParsedEspTime, 'hour' | 'minute' | 'second'>) {
    return `${pad(parsed.hour)}:${pad(parsed.minute)}:${pad(parsed.second)}`;
}

export function formatDate(parsed: Pick<ParsedEspTime, 'weekday' | 'day' | 'month' | 'year'>) {
    return `${parsed.weekday}  ${pad(parsed.day)}/${pad(parsed.month)}/${parsed.year}`;
}