export const RTC_TOPICS = {
    time: 'esp32/rtc/time',
    command: 'esp32/rtc/command',
} as const;

export type BrokerMode = 'hivemq' | 'local';

const BROKER_STORAGE_KEY = 'dongho-broker';

export function loadBrokerMode(): BrokerMode {
    const saved = localStorage.getItem(BROKER_STORAGE_KEY);
    if (saved === 'hivemq' || saved === 'local') return saved;
    return 'hivemq';
}

export function saveBrokerMode(mode: BrokerMode) {
    localStorage.setItem(BROKER_STORAGE_KEY, mode);
}

export function brokerWebSocketUrl(mode: BrokerMode): string {
    if (mode === 'hivemq') return 'wss://broker.hivemq.com:8884/mqtt';
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${location.host}/mqtt`;
}