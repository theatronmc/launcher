import { Hash, Monitor, Server, Smartphone } from "lucide-react";
import { AddressTile } from "launcher/renderer/features/local-server/components/address-tile.tsx";
import { splitLocalAddress } from "launcher/renderer/features/local-server/utils/local-address.ts";
import { useLauncherIntl } from "launcher/renderer/i18n/use-launcher-intl.ts";

/**
 * The server's address on this network as tiles to copy from: Java's `host:port`, and with Bedrock
 * Support Bedrock's IP and port apart, as its client asks for them (Geyser listens on the same
 * number over UDP, on every interface).
 */
export function LocalAddressCard({
  address,
  bedrock,
}: {
  address: string | null;
  bedrock: boolean;
}) {
  const { t } = useLauncherIntl();
  const parts = address ? splitLocalAddress(address) : null;
  return (
    <div className="glass flex flex-col gap-4 rounded-[28px] p-5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-muted-foreground text-xs font-medium tracking-wide uppercase">
          {t("Address.title")}
        </span>
        <Server className="text-muted-foreground size-4 shrink-0" aria-hidden />
      </div>
      <AddressTile
        icon={Monitor}
        tone="java"
        label={t("Address.java")}
        copyLabel={t("Address.copyJava")}
        value={address}
      />
      {bedrock && parts ? (
        <div className="grid grid-cols-[minmax(0,2fr)_minmax(0,1fr)] gap-2">
          <AddressTile
            icon={Smartphone}
            tone="bedrock"
            label={t("Address.bedrockIp")}
            copyLabel={t("Address.copyBedrockIp")}
            value={parts.host}
          />
          <AddressTile
            icon={Hash}
            tone="port"
            label={t("Address.port")}
            copyLabel={t("Address.copyBedrockPort")}
            value={parts.port}
          />
        </div>
      ) : null}
    </div>
  );
}
