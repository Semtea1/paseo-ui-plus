import { useEffect, useState } from "react";
import { Image, Pressable, Text, View } from "react-native";
import { useAgent, useRpc, useWorkspaceLayout } from "@getpaseo/plugin/client";
import type { PluginTheme } from "@getpaseo/plugin";
import { agentImagesRpc, imageReadRpc } from "../shared/rpc";
import type { UploadedImage } from "../shared/message";

interface Loaded {
  dataUri: string | null;
  width: number | null;
  height: number | null;
  error: string | null;
}

interface ImageThumbProps {
  path: string;
  theme: PluginTheme;
  onOpen: (path: string) => void;
}

const THUMB_SIZE = 168;

/** One image thumbnail; clicking opens the file in Paseo's native viewer. */
export function ImageThumb({ path, theme, onOpen }: ImageThumbProps) {
  const load = useRpc(imageReadRpc);
  const [loaded, setLoaded] = useState<Loaded | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoaded(null);
    load({ path })
      .then((result) => {
        if (cancelled) return;
        setLoaded({ dataUri: result.dataUri, width: result.width, height: result.height, error: result.error });
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setLoaded({ dataUri: null, width: null, height: null, error: String(error) });
      });
    return () => {
      cancelled = true;
    };
  }, [path, load]);

  const frame = {
    width: THUMB_SIZE,
    height: THUMB_SIZE * 0.62,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface1,
    alignItems: "center" as const,
    justifyContent: "center" as const,
  };

  if (loaded === null) {
    return (
      <View style={frame}>
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>…</Text>
      </View>
    );
  }

  if (loaded.error || !loaded.dataUri) {
    return (
      <View style={{ ...frame, paddingHorizontal: 8 }}>
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }} numberOfLines={3}>
          {loaded.error ?? "Image unavailable"}
        </Text>
      </View>
    );
  }

  return (
    <Pressable onPress={() => onOpen(path)} accessibilityLabel="Open image in file viewer">
      <View style={{ gap: 4, alignItems: "center" }}>
        <Image
          source={{ uri: loaded.dataUri }}
          style={{ width: THUMB_SIZE, height: THUMB_SIZE * 0.62, borderRadius: 10, borderWidth: 1, borderColor: theme.colors.border }}
          resizeMode="cover"
        />
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 10 }}>
          {loaded.width && loaded.height ? `${loaded.width}×${loaded.height}` : "image"}
        </Text>
      </View>
    </Pressable>
  );
}

interface UserMessageImagesProps {
  agentId: string;
  messageId: string | null;
  theme: PluginTheme;
}

/** Images of one user message, looked up from the daemon by message id. */
export function UserMessageImages({ agentId, messageId, theme }: UserMessageImagesProps) {
  const lookup = useRpc(agentImagesRpc);
  const agent = useAgent(agentId);
  const layout = useWorkspaceLayout(agent?.workspaceId ?? "");
  const [images, setImages] = useState<UploadedImage[] | null>(null);

  useEffect(() => {
    if (!messageId) {
      setImages([]);
      return;
    }
    let cancelled = false;
    lookup({ agentId, messageId })
      .then((result) => {
        if (!cancelled) setImages(result.images);
      })
      .catch(() => {
        if (!cancelled) setImages([]);
      });
    return () => {
      cancelled = true;
    };
  }, [agentId, messageId, lookup]);

  if (images === null || images.length === 0) return null;

  const openInViewer = (path: string) => {
    try {
      layout.open({ panelId: "paseo/file", params: { path } });
    } catch {
      // The tab may already be open with this path; reveal it.
      try {
        layout.open({ panelId: "paseo/file", params: { path } }, { placement: { type: "focused" } });
      } catch {
        // Best effort: the thumbnail still shows the image.
      }
    }
  };

  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
      {images.map((image) => (
        <ImageThumb key={image.id} path={image.path} theme={theme} onOpen={openInViewer} />
      ))}
    </View>
  );
}
