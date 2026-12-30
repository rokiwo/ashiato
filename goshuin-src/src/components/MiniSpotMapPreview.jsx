import React, { useEffect, useRef } from 'react';
import L from 'leaflet';
import { ExternalLink, MapPin } from 'lucide-react';

/**
 * 登録画面で「本当にこの場所か？」を1秒で目視確認できるミニ地図プレビュー（Leaflet）
 * ・Googleタイルを使用し、誤タップ防止のため操作は控えめ（ズーム＋ピン表示）
 */
export default function MiniSpotMapPreview({ lat, lng, name = '', address = '', type = 'shrine' }) {
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const markerRef = useRef(null);

  const hasCoord = Number.isFinite(Number(lat)) && Number.isFinite(Number(lng));
  const numLat = hasCoord ? Number(lat) : 0;
  const numLng = hasCoord ? Number(lng) : 0;

  useEffect(() => {
    if (!hasCoord || !containerRef.current) return;

    if (!mapRef.current) {
      const map = L.map(containerRef.current, {
        center: [numLat, numLng],
        zoom: 15,
        zoomControl: true,
        attributionControl: false,
        dragging: true,
        scrollWheelZoom: false
      });

      L.tileLayer('https://mt1.google.com/vt/lyrs=m&x={x}&y={y}&z={z}', {
        maxZoom: 19
      }).addTo(map);

      const pinColor = type === 'temple' ? '#1f4e3d' : '#c93a40';
      const icon = L.divIcon({
        className: 'mini-preview-pin',
        html: `<div style="width:26px;height:26px;border-radius:999px;background:${pinColor};border:2.5px solid #fff;box-shadow:0 3px 10px rgba(0,0,0,0.35);display:flex;align-items:center;justify-content:center;color:#fff;font-size:13px;">${type === 'temple' ? '☸' : '⛩'}</div>`,
        iconSize: [26, 26],
        iconAnchor: [13, 13]
      });

      markerRef.current = L.marker([numLat, numLng], { icon }).addTo(map);
      mapRef.current = map;

      setTimeout(() => {
        try { map.invalidateSize(); } catch {}
      }, 120);
    } else {
      mapRef.current.setView([numLat, numLng], 15, { animate: true });
      if (markerRef.current) {
        markerRef.current.setLatLng([numLat, numLng]);
      }
      setTimeout(() => {
        try { mapRef.current?.invalidateSize(); } catch {}
      }, 80);
    }
  }, [hasCoord, numLat, numLng, type]);

  useEffect(() => {
    return () => {
      if (mapRef.current) {
        try { mapRef.current.remove(); } catch {}
        mapRef.current = null;
        markerRef.current = null;
      }
    };
  }, []);

  if (!hasCoord) return null;

  const gmapQuery = encodeURIComponent([name, address].filter(Boolean).join(' ') || `${numLat},${numLng}`);
  const gmapUrl = `https://www.google.com/maps/search/?api=1&query=${gmapQuery}`;

  return (
    <div className="rounded-xl overflow-hidden border border-kin/60 bg-washi shadow-sm">
      <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 bg-sumi text-washi text-[10px]">
        <span className="font-serif font-bold flex items-center gap-1 min-w-0 truncate">
          <MapPin className="w-3 h-3 text-kin shrink-0" />
          <span className="truncate">登録位置プレビュー：{name || '選択中'}</span>
        </span>
        <a
          href={gmapUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full bg-washi/15 hover:bg-washi/25 text-kin font-bold whitespace-nowrap shrink-0"
        >
          <span>Googleマップで確認</span>
          <ExternalLink className="w-2.5 h-2.5" />
        </a>
      </div>
      <div ref={containerRef} style={{ height: '148px', width: '100%' }} />
    </div>
  );
}
