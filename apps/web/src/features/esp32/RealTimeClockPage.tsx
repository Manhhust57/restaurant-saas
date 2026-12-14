import { useCallback, useEffect, useRef, useState } from 'react';
import mqtt, { type MqttClient } from 'mqtt';
import {
    addSeconds,
    formatDate,
    formatTime,
    parseEspTime,
    type ParsedEspTime,
} from './esp32Time';
import {
    brokerWebSocketUrl,
    loadBrokerMode,
    RTC_TOPICS,
    saveBrokerMode,
    type BrokerMode,
} from './realTimeTopics';
import styles from './RealTimeClockPage.module.css';

type StatusMode = 'wait' | 'live' | 'stale' | 'bad';

function readField(text: string, max: number): number | null {
    const trimmed = text.trim();
    if (!/^\d{1,2}$/.test(trimmed)) return null;
    const value = Number(trimmed);
    if (value > max) return null;
    return value;
}

function phoneTime(): Pick<ParsedEspTime, 'hour' | 'minute' | 'second'> {
    const now = new Date();
    return { hour: now.getHours(), minute: now.getMinutes(), second: now.getSeconds() };
}

function waitingText(brokerMode: BrokerMode): string {
    if (brokerMode === 'local') {
        return 'Không thấy ESP32 trên broker máy này. Nếu board vẫn trỏ broker.hivemq.com, chuyển Broker sang HiveMQ. Hoặc sửa mqtt_server thành IP LAN rồi nạp lại.';
    }
    return 'Chưa thấy esp32/rtc/time. ESP32 phải đang nối WiFi và publish lên cùng broker.';
}

function brokerHintText(brokerMode: BrokerMode, lanIp: string | null): string {
    if (brokerMode === 'hivemq') {
        return 'Đang dùng broker public.';
    }
    const ip = lanIp || 'IP_MAY_TINH';
    return `Trong code ESP32, đặt mqtt_server = "${ip}" rồi nạp lại. Topic giữ nguyên.`;
}

type TimeFieldProps = {
    id: string;
    label: string;
    value: string;
    max: number;
    onChange: (value: string) => void;
};

function TimeField({ id, label, value, max, onChange }: TimeFieldProps) {
    const step = (dir: number) => {
        const current = readField(value, max) ?? 0;
        const next = (current + dir + (max + 1)) % (max + 1);
        onChange(String(next));
    };

    return (
        <div className={styles.field}>
            <span>{label}</span>
            <div className={styles.stepRow}>
                <button type="button" aria-label={`Giảm ${label}`} onClick={() => step(-1)}>
                    −
                </button>
                <input
                    id={id}
                    inputMode="numeric"
                    maxLength={2}
                    value={value}
                    onChange={(event) => onChange(event.target.value)}
                />
                <button type="button" aria-label={`Tăng ${label}`} onClick={() => step(1)}>
                    +
                </button>
            </div>
        </div>
    );
}

export default function RealTimeClockPage() {
    const [brokerMode, setBrokerMode] = useState<BrokerMode>(() => loadBrokerMode());
    const [statusMode, setStatusMode] = useState<StatusMode>('wait');
    const [statusText, setStatusText] = useState('Đang khởi động…');
    const [displayTime, setDisplayTime] = useState('--:--:--');
    const [displayDate, setDisplayDate] = useState('Chưa nhận được giờ từ ESP32');
    const [freshText, setFreshText] = useState('');
    const [bannerText, setBannerText] = useState('');
    const [showBanner, setShowBanner] = useState(false);
    const [formStatus, setFormStatus] = useState('');
    const [rawPayload, setRawPayload] = useState('—');
    const [lanHint, setLanHint] = useState('');
    const [hour, setHour] = useState('');
    const [minute, setMinute] = useState('');
    const [second, setSecond] = useState('');

    const anchorRef = useRef<{ parsed: ParsedEspTime; at: number } | null>(null);
    const clientRef = useRef<MqttClient | null>(null);
    const inputsDirtyRef = useRef(false);
    const linkUpRef = useRef(false);
    const connectedAtRef = useRef(0);
    const statusModeRef = useRef<StatusMode>('wait');

    const setStatus = useCallback((mode: StatusMode, text: string) => {
        statusModeRef.current = mode;
        setStatusMode(mode);
        setStatusText(text);
    }, []);

    const fillInputs = useCallback((parsed: Pick<ParsedEspTime, 'hour' | 'minute' | 'second'>) => {
        setHour(String(parsed.hour));
        setMinute(String(parsed.minute));
        setSecond(String(parsed.second));
    }, []);

    const paint = useCallback(() => {
        const anchor = anchorRef.current;
        const linkUp = linkUpRef.current;
        const connectedAt = connectedAtRef.current;
        const mode = brokerMode;

        if (!anchor) {
            setDisplayTime('--:--:--');
            setDisplayDate('Chưa nhận được giờ từ ESP32');
            setFreshText('');
            const silentFor = linkUp ? Date.now() - connectedAt : 0;
            const show = linkUp && silentFor > 8000;
            setShowBanner(show);
            if (show) setBannerText(waitingText(mode));
            return;
        }

        const elapsed = Math.max(0, Math.round((Date.now() - anchor.at) / 1000));
        const shown = addSeconds(anchor.parsed, elapsed);
        setDisplayTime(formatTime(shown));
        setDisplayDate(formatDate(shown));

        const currentStatus = statusModeRef.current;
        if (elapsed < 12) {
            setFreshText(elapsed < 2 ? 'ESP32 vừa gửi' : `ESP32 gửi ${elapsed} giây trước`);
            if (currentStatus === 'wait' || currentStatus === 'live' || currentStatus === 'stale') {
                setStatus('live', 'ESP32 đang gửi giờ');
            }
            setShowBanner(false);
            return;
        }

        setFreshText(
            `Mất tín hiệu ESP32 ${elapsed} giây. Giờ trên màn hình đang cộng tiếp từ mốc cuối.`,
        );
        if (currentStatus === 'live' || currentStatus === 'stale') {
            setStatus('stale', 'Mất tín hiệu ESP32');
        }
        setShowBanner(true);
        setBannerText(waitingText(mode));
    }, [brokerMode, setStatus]);

    const publishTime = useCallback(
        (parts: Pick<ParsedEspTime, 'hour' | 'minute' | 'second'>) => {
            const client = clientRef.current;
            if (!client?.connected) {
                setFormStatus('Chưa nối được broker.');
                return;
            }
            const payload = JSON.stringify({ h: parts.hour, m: parts.minute, s: parts.second });
            client.publish(RTC_TOPICS.command, payload, { qos: 0 }, (err) => {
                if (err) {
                    setFormStatus('Không gửi được lệnh.');
                    return;
                }
                setFormStatus(`Đã gửi ${formatTime(parts)}. Đồng hồ nhận lệnh nếu ESP32 đang online.`);
            });
        },
        [],
    );

    useEffect(() => {
        paint();
        const timer = window.setInterval(paint, 250);
        return () => window.clearInterval(timer);
    }, [paint]);

    useEffect(() => {
        let cancelled = false;
        (async () => {
            try {
                const response = await fetch('/api/info');
                const info = (await response.json()) as { addresses?: string[]; httpPort?: number };
                if (cancelled) return;
                const addrs = info.addresses ?? [];
                setLanHint(
                    addrs.length
                        ? `Mở app trên điện thoại: http://${addrs[0]}:${info.httpPort ?? ''}`
                        : 'Không thấy IP LAN. Điện thoại phải cùng WiFi với máy tính.',
                );
            } catch {
                if (!cancelled) setLanHint('');
            }
        })();
        return () => {
            cancelled = true;
        };
    }, []);

    useEffect(() => {
        anchorRef.current = null;
        linkUpRef.current = false;
        connectedAtRef.current = 0;
        paint();

        const previous = clientRef.current;
        if (previous) {
            previous.removeAllListeners();
            previous.end(true);
            clientRef.current = null;
        }

        setStatus('wait', 'Đang nối broker');

        const client = mqtt.connect(brokerWebSocketUrl(brokerMode), {
            clientId: `dongho-app-${Math.random().toString(16).slice(2, 8)}`,
            reconnectPeriod: 2000,
            connectTimeout: 8000,
            clean: true,
        });
        clientRef.current = client;

        client.on('connect', () => {
            linkUpRef.current = true;
            connectedAtRef.current = Date.now();
            client.subscribe(RTC_TOPICS.time);
            setStatus('wait', 'Đã nối broker, đang chờ ESP32');
            setShowBanner(false);
        });

        client.on('message', (topic, payload) => {
            if (topic !== RTC_TOPICS.time) return;
            const text = payload.toString();
            setRawPayload(text);
            const parsed = parseEspTime(text);
            if (!parsed) return;
            anchorRef.current = { parsed, at: Date.now() };
            if (!inputsDirtyRef.current) fillInputs(parsed);
            paint();
        });

        client.on('error', () => {
            setStatus('bad', 'Lỗi kết nối broker');
        });

        client.on('close', () => {
            linkUpRef.current = false;
            if (statusModeRef.current !== 'bad') setStatus('bad', 'Mất kết nối broker');
        });

        return () => {
            client.removeAllListeners();
            client.end(true);
            if (clientRef.current === client) clientRef.current = null;
        };
    }, [brokerMode, fillInputs, paint, setStatus]);

    const lanIp = (() => {
        const match = lanHint.match(/http:\/\/([\d.]+):/);
        return match?.[1] ?? null;
    })();

    function onBrokerChange(mode: BrokerMode) {
        saveBrokerMode(mode);
        inputsDirtyRef.current = false;
        setBrokerMode(mode);
    }

    function markInputsDirty() {
        inputsDirtyRef.current = true;
    }

    return (
        <div className={styles.page}>
            <div className={styles.shell}>
                <header className={styles.header}>
                    <h1>Đồng hồ ESP32</h1>
                    <p>Xem giờ realtime qua MQTT và gửi lệnh chỉnh giờ tới board.</p>
                </header>

                <div className={styles.status} data-mode={statusMode}>
                    <span className={styles.statusDot} aria-hidden />
                    <span>{statusText}</span>
                </div>

                <section className={styles.clockCard} aria-live="polite">
                    <p className={styles.time}>{displayTime}</p>
                    <p className={styles.date}>{displayDate}</p>
                    <p className={styles.fresh}>{freshText}</p>
                </section>

                {showBanner && (
                    <div className={styles.banner} role="status">
                        {bannerText}
                    </div>
                )}

                <section className={styles.panel}>
                    <label>
                        Broker MQTT
                        <select
                            value={brokerMode}
                            onChange={(event) => onBrokerChange(event.target.value as BrokerMode)}
                        >
                            <option value="hivemq">HiveMQ (broker.hivemq.com)</option>
                            <option value="local">Máy này (WebSocket /mqtt)</option>
                        </select>
                    </label>
                    <p className={styles.hint}>{brokerHintText(brokerMode, lanIp)}</p>
                    {lanHint ? <p className={styles.meta}>{lanHint}</p> : null}

                    <div className={styles.fields}>
                        <TimeField
                            id="hour"
                            label="Giờ"
                            value={hour}
                            max={23}
                            onChange={(value) => {
                                markInputsDirty();
                                setHour(value);
                            }}
                        />
                        <TimeField
                            id="minute"
                            label="Phút"
                            value={minute}
                            max={59}
                            onChange={(value) => {
                                markInputsDirty();
                                setMinute(value);
                            }}
                        />
                        <TimeField
                            id="second"
                            label="Giây"
                            value={second}
                            max={59}
                            onChange={(value) => {
                                markInputsDirty();
                                setSecond(value);
                            }}
                        />
                    </div>

                    <div className={styles.actions}>
                        <button
                            type="button"
                            className={styles.syncBtn}
                            onClick={() => {
                                const parts = phoneTime();
                                fillInputs(parts);
                                inputsDirtyRef.current = true;
                                publishTime(parts);
                            }}
                        >
                            Đồng bộ giờ điện thoại
                        </button>
                        <button
                            type="button"
                            className={styles.sendBtn}
                            onClick={() => {
                                const h = readField(hour, 23);
                                const m = readField(minute, 59);
                                const s = readField(second, 59);
                                if (h == null || m == null || s == null) {
                                    setFormStatus('Giờ 0–23, phút và giây 0–59.');
                                    return;
                                }
                                publishTime({ hour: h, minute: m, second: s });
                            }}
                        >
                            Gửi lệnh
                        </button>
                    </div>
                    <p className={styles.formStatus}>{formStatus}</p>
                    <p className={styles.meta}>
                        Topic giờ: {RTC_TOPICS.time} · Lệnh: {RTC_TOPICS.command}
                    </p>
                    <p className={styles.meta}>ESP32 gửi: {rawPayload}</p>
                </section>
            </div>
        </div>
    );
}