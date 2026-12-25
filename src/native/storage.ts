// SPDX-License-Identifier: BSD-2-Clause

/** Settings in the browser, one prefix per game. A browser that blocks storage just forgets them. */
export interface Storage {
    get(key: string, fallback: string): string;
    set(key: string, value: string | number | boolean): void;
    flag(key: string, fallback: boolean): boolean;
    /** A saved object, or an empty one. */
    data<T extends object = Record<string, any>>(key: string): T;
    setData(key: string, value: object): void;
}

export function createStorage(prefix: string): Storage {
    const read = (key: string) => {
        try {
            return localStorage.getItem(prefix + key);
        } catch {
            return null;
        }
    };
    const write = (key: string, value: string) => {
        try {
            localStorage.setItem(prefix + key, value);
        } catch { /* not allowed or full */ }
    };
    return {
        get: (key, fallback) => read(key) ?? fallback,
        set: (key, value) => write(key, String(value)),
        flag: (key, fallback) => (read(key) ?? String(fallback)) === "true",
        data(key) {
            try {
                return JSON.parse(read(key) ?? "{}") ?? {};
            } catch {
                return {};
            }
        },
        setData: (key, value) => write(key, JSON.stringify(value)),
    };
}
