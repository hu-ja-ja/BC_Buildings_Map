export {};

declare global {
  interface HexMapInstance {
    whenReady(): Promise<unknown>;
    createLayer(id: string, options?: Record<string, unknown>): unknown;
    clearLayer(id: string): unknown;
    removeLayer(id: string): unknown;
    addMarker(options: Record<string, unknown>): unknown;
    flyTo(x: number, y: number, options?: Record<string, unknown>): unknown;
    on(event: string, handler: (payload: unknown) => void): unknown;
    destroy(): void;
  }

  interface HexMapClass {
    create(
      container: string | HTMLElement,
      options: Record<string, unknown>,
    ): HexMapInstance;
  }

  interface Window {
    HexMap?: {
      HexMap: HexMapClass;
    };
  }
}
