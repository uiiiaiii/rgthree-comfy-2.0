const watchers = new WeakMap();
const observed = new WeakMap();
function findDescriptor(obj, prop) {
    let target = obj;
    for (let depth = 0; depth < 8 && target; depth++) {
        const desc = Object.getOwnPropertyDescriptor(target, prop);
        if (desc) {
            return desc;
        }
        target = Object.getPrototypeOf(target);
    }
    return null;
}
export function watchObjectProperty(obj, prop, listener) {
    var _a, _b;
    if (!obj) {
        return () => { };
    }
    let props = watchers.get(obj);
    if (!props) {
        props = new Map();
        watchers.set(obj, props);
    }
    let listeners = props.get(prop);
    if (!listeners) {
        listeners = new Set();
        props.set(prop, listeners);
    }
    listeners.add(listener);
    let seen = observed.get(obj);
    if (!seen) {
        seen = new Set();
        observed.set(obj, seen);
    }
    if (!seen.has(prop)) {
        seen.add(prop);
        const desc = findDescriptor(obj, prop);
        if (desc) {
            try {
                if (desc.get && desc.set) {
                    Object.defineProperty(obj, prop, {
                        configurable: true,
                        enumerable: (_a = desc.enumerable) !== null && _a !== void 0 ? _a : true,
                        get() {
                            return desc.get.call(this);
                        },
                        set(value) {
                            var _a;
                            var _b;
                            desc.set.call(this, value);
                            for (const cb of (_b = (_a = watchers.get(this)) === null || _a === void 0 ? void 0 : _a.get(prop)) !== null && _b !== void 0 ? _b : []) {
                                cb();
                            }
                        },
                    });
                }
                else {
                    let current = obj[prop];
                    Object.defineProperty(obj, prop, {
                        configurable: true,
                        enumerable: (_b = desc.enumerable) !== null && _b !== void 0 ? _b : true,
                        get() {
                            return current;
                        },
                        set(value) {
                            var _a;
                            var _b;
                            current = value;
                            for (const cb of (_b = (_a = watchers.get(this)) === null || _a === void 0 ? void 0 : _a.get(prop)) !== null && _b !== void 0 ? _b : []) {
                                cb();
                            }
                        },
                    });
                }
            }
            catch {
            }
        }
    }
    return () => {
        var _a, _b;
        (_b = (_a = watchers.get(obj)) === null || _a === void 0 ? void 0 : _a.get(prop)) === null || _b === void 0 ? void 0 : _b.delete(listener);
    };
}
