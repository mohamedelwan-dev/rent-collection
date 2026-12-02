import { Suspense } from "react";
import { RentCollectionApp } from "@/components/rent-collection/rent-collection-app";

export default function Page() {
  return (
    <Suspense
      fallback={
        <div className="rc-boot">
          <div className="rc-boot-inner">
            <div className="rc-boot-mark">R</div>
            <div className="rc-spinner" />
            <div className="rc-boot-copy">Loading workspace</div>
          </div>
        </div>
      }
    >
      <RentCollectionApp />
    </Suspense>
  );
}