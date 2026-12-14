import { lazy, Suspense, type ComponentProps } from "react";
import type * as Picker from "./PhotoReferenceInput";
import type { PhotoFocusInput as FocusInput } from "./PhotoFocusInput";

const Single = lazy(() => import("./PhotoReferenceInput").then(m => ({ default: m.PhotoReferenceInput })));
const ArrayPicker = lazy(() => import("./PhotoReferenceInput").then(m => ({ default: m.PhotoArrayInput })));
const Focus = lazy(() => import("./PhotoFocusInput").then(m => ({ default: m.PhotoFocusInput })));
const Story = lazy(() => import("./PhotoStoryDraftInput").then(m => ({ default: m.PhotoStoryDraftInput })));
const Phones = lazy(() => import("./IPhoneDevices").then(m => ({ default: m.IPhoneDevices })));
const Gifts = lazy(() => import("./PhotoGiftRecords"));
const loading = <span role="status">正在加载…</span>;
export function PhotoReferenceInput(props: ComponentProps<typeof Picker.PhotoReferenceInput>) {
  return (
    <Suspense fallback={loading}>
      <Single {...props} />
    </Suspense>
  );
}
export function PhotoArrayInput(props: ComponentProps<typeof Picker.PhotoArrayInput>) {
  return (
    <Suspense fallback={loading}>
      <ArrayPicker {...props} />
    </Suspense>
  );
}
export function PhotoFocusInput(props: ComponentProps<typeof FocusInput>) {
  return (
    <Suspense fallback={loading}>
      <Focus {...props} />
    </Suspense>
  );
}
export function PhotoStoryDraftInput() {
  return (
    <Suspense fallback={loading}>
      <Story />
    </Suspense>
  );
}
export function IPhoneDevices() {
  return (
    <Suspense fallback={loading}>
      <Phones />
    </Suspense>
  );
}
export function PhotoGiftRecords() {
  return (
    <Suspense fallback={loading}>
      <Gifts />
    </Suspense>
  );
}
