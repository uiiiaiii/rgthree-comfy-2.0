const OBSERVED = Symbol("rgthreeModeObserved");
const watchers = new WeakMap();
function findModeAccessor(node) {
    let proto = Object.getPrototypeOf(node);
    for (let depth = 0; depth < 8 && proto; depth++) {
        const desc = Object.getOwnPropertyDescriptor(proto, "mode");
        if ((desc === null || desc === void 0 ? void 0 : desc.get) && (desc === null || desc === void 0 ? void 0 : desc.set)) {
            return desc;
        }
        proto = Object.getPrototypeOf(proto);
    }
    return null;
}
export function watchNodeMode(node, listener) {
    if (!node) {
        return () => { };
    }
    let set = watchers.get(node);
    if (!set) {
        set = new Set();
        watchers.set(node, set);
    }
    set.add(listener);
    if (!node[OBSERVED]) {
        const desc = findModeAccessor(node);
        if (desc) {
            try {
                Object.defineProperty(node, "mode", {
                    configurable: true,
                    get() {
                        return desc.get.call(this);
                    },
                    set(value) {
                        var _a;
                        desc.set.call(this, value);
                        for (const cb of (_a = watchers.get(this)) !== null && _a !== void 0 ? _a : []) {
                            try {
                                cb();
                            }
                            catch {
                            }
                        }
                    },
                });
                node[OBSERVED] = true;
            }
            catch {
            }
        }
    }
    return () => {
        var _a;
        (_a = watchers.get(node)) === null || _a === void 0 ? void 0 : _a.delete(listener);
    };
}
