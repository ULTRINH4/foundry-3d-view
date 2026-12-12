/**
 * The 3D view (render/view3d.mjs) is one class written in several files: walls, tokens, terrain
 * and lighting each live in their own module as a class holding only methods. `mixin` copies those
 * methods (and getters) onto the view class, so everywhere else there is a single View3D.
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
