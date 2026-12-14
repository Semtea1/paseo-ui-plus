import { useEffect, useState } from "react";
import { Image, Pressable, Text, View } from "react-native";
import { useRpc } from "@getpaseo/plugin/client";
import type { PluginTheme } from "@getpaseo/plugin";
import { imageReadRpc } from "../shared/rpc";

interface Loaded {
  dataUri: string | null;
  width: number | null;
  height: number | null;
  error: string | null;
}

interface ImageThumbProps {
  path: string;
  theme: PluginTheme;
  onPress: (loaded: NonNullable<Loaded>) => void;
}

const THUMB_SIZE = 132;

/** One image thumbnail inside a user message. */
export function ImageThumb({ path, theme, onPress }: ImageThumbProps) {
  const load = useRpc(imageReadRpc);
  const [loaded, setLoaded] = useState<Loaded | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoaded(null);
    load({ path })
      .then((result) => {
        if (cancelled) return;
        setLoaded({
          dataUri: result.dataUri,
          width: result.width,
          height: result.height,
          error: result.error,
        });
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setLoaded({ dataUri: null, width: null, height: null, error: String(error) });
      });
    return () => {
      cancelled = true;
    };
  }, [path, load]);

  if (loaded === null) {
    return (
      <View
        style={{
          width: THUMB_SIZE,
          height: THUMB_SIZE * 0.66,
          borderRadius: 8,
          borderWidth: 1,
          borderColor: theme.colors.border,
          backgroundColor: theme.colors.surface1,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>…</Text>
      </View>
    );
  }

  if (loaded.error || !loaded.dataUri) {
    return (
      <View
        style={{
          width: THUMB_SIZE,
          height: THUMB_SIZE * 0.66,
          borderRadius: 8,
          borderWidth: 1,
          borderColor: theme.colors.border,
          backgroundColor: theme.colors.surface1,
          alignItems: "center",
          justifyContent: "center",
          paddingHorizontal: 6,
        }}
      >
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 10 }} numberOfLines={3}>
          {loaded.error ?? "Image unavailable"}
        </Text>
      </View>
    );
  }

  return (
    <Pressable onPress={() => onPress(loaded)}>
      <Image
        source={{ uri: loaded.dataUri }}
        style={{ width: THUMB_SIZE, height: THUMB_SIZE * 0.66, borderRadius: 8, resizeMode: "cover" }}
        accessibilityLabel="Attached image"
      />
    </Pressable>
  );
}
