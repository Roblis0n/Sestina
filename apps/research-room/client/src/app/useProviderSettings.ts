import { useCallback, useEffect, useState } from "react";
import { researchRoomApi } from "../api/client.js";
import type { AppLanguage, ProviderStatusDto } from "../api/dto.js";

/** Kernel settings load independently when opened; the older room can load both at startup. */
export function useProviderSettings(lazy: boolean, language: AppLanguage) {
  const [provider, setProvider] = useState<ProviderStatusDto>();
  const [secondProvider, setSecondProvider] = useState<ProviderStatusDto>();
  const [providerOpen, setProviderOpenState] = useState(false);
  const [secondOpen, setSecondOpenState] = useState(false);
  const [failed, setFailed] = useState<"primary" | "second">();
  const [attempt, setAttempt] = useState(0);

  const loadBoth = useCallback(async () => {
    const [primary, second] = await Promise.all([
      researchRoomApi.provider(),
      researchRoomApi.secondOpinionProvider(),
    ]);
    setProvider(primary);
    setSecondProvider(second);
  }, []);

  useEffect(() => {
    if (!lazy || (!providerOpen && !secondOpen)) return;
    let current = true;
    const second = secondOpen;
    setFailed(undefined);
    (second ? setSecondProvider : setProvider)(undefined);
    const read = second ? researchRoomApi.secondOpinionProvider() : researchRoomApi.provider();
    void read.then(value => {
      if (current) (second ? setSecondProvider : setProvider)(value);
    }).catch(() => {
      if (current) setFailed(second ? "second" : "primary");
    });
    return () => { current = false; };
  }, [lazy, providerOpen, secondOpen, attempt]);

  function setProviderOpen(open: boolean) {
    if (lazy && open) {
      setFailed(undefined);
      setProvider(undefined);
      setSecondOpenState(false);
    }
    setProviderOpenState(open);
  }
  function setSecondOpen(open: boolean) {
    if (lazy && open) {
      setFailed(undefined);
      setSecondProvider(undefined);
      setProviderOpenState(false);
    }
    setSecondOpenState(open);
  }
  function retry() {
    setFailed(undefined);
    setAttempt(value => value + 1);
  }
  const connectionError = failed === "primary"
    ? language === "en" ? "Could not read the assessment service configuration." : "无法读取评估服务配置。"
    : failed === "second"
      ? language === "en" ? "Could not read the second-opinion service configuration." : "无法读取第二意见服务配置。"
      : undefined;

  return {
    provider, setProvider, secondProvider, setSecondProvider,
    providerOpen, setProviderOpen, secondOpen, setSecondOpen,
    connectionError, retry, loadBoth,
  };
}
