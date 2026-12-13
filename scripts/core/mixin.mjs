/**
 * One class written in several files. The 3D view (render/view3d.mjs) and the Foundry controller
 * (foundry/controller.mjs) are big, so their methods are grouped into parts: each part is a class
 * holding only methods, in its own module. `mixin` copies those methods (and getters) onto the main
 * class, so everywhere else there is a single View3D and a single controller.
 */
export function mixin(target, ...parts) {
  for (const part of parts) {
    for (const key of Reflect.ownKeys(part.prototype)) {
      if (key === "constructor") continue;
      if (Object.hasOwn(target.prototype, key)) throw new Error(`mixin: ${target.name}.${String(key)} is defined twice`);
      Object.defineProperty(target.prototype, key, Object.getOwnPropertyDescriptor(part.prototype, key));
    }
  }
  return target;
}
