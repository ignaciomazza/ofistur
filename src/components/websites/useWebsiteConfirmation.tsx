"use client";

import { useCallback, useState } from "react";
import { WebsiteDiscardDialog } from "./WebsiteDiscardDialog";

export function useWebsiteConfirmation(description?: string) {
  const [pending, setPending] = useState<{ proceed: () => void } | null>(null);
  const request = useCallback((proceed: () => void) => {
    setPending({ proceed });
  }, []);

  return {
    request,
    dialog: (
      <WebsiteDiscardDialog
        open={Boolean(pending)}
        description={description}
        onCancel={() => setPending(null)}
        onDiscard={() => {
          setPending(null);
          pending?.proceed();
        }}
      />
    ),
  };
}
