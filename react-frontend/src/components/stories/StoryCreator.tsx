// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * StoryCreator — Fullscreen modal for creating stories.
 *
 * Supports four modes:
 * - Photo: upload/take a photo with optional text overlay, filter and drawing
 * - Video: upload/record a video (up to 30 seconds are shown)
 * - Text: text on a gradient background
 * - Poll: question with 2-4 answer options
 *
 * What the member sees in the preview is what gets posted: a chosen filter and
 * any drawing are baked into the uploaded photo (they used to be preview-only).
 */

import { useState, useRef, useCallback, useEffect } from 'react';
import X from 'lucide-react/icons/x';
import Camera from 'lucide-react/icons/camera';
import Type from 'lucide-react/icons/type';
import BarChart3 from 'lucide-react/icons/chart-column';
import ImagePlus from 'lucide-react/icons/image-plus';
import Video from 'lucide-react/icons/video';
import Send from 'lucide-react/icons/send';
import Trash2 from 'lucide-react/icons/trash-2';
import Plus from 'lucide-react/icons/plus';
import Minus from 'lucide-react/icons/minus';
import Globe from 'lucide-react/icons/globe';
import Users from 'lucide-react/icons/users';
import Heart from 'lucide-react/icons/heart';
import SwitchCamera from 'lucide-react/icons/switch-camera';
import Circle from 'lucide-react/icons/circle';
import Square from 'lucide-react/icons/square';
import Pencil from 'lucide-react/icons/pencil';
import Eraser from 'lucide-react/icons/eraser';
import TriangleAlert from 'lucide-react/icons/triangle-alert';
import { useTranslation } from 'react-i18next';
import { useToast } from '@/contexts';
import { api } from '@/lib/api';
import { logError } from '@/lib/logger';
import { compressImage } from '@/lib/compress-image';
import { Button, Input, Modal, ModalBody, ModalContent, Textarea } from '@/components/ui';
import { CloseFriendsModal, type CloseFriend } from './CloseFriendsModal';

// ─────────────────────────────────────────────────────────────────────────────
// Constants
// ─────────────────────────────────────────────────────────────────────────────

type StoryMode = 'photo' | 'video' | 'text' | 'poll';
type Audience = 'everyone' | 'connections' | 'close_friends';

/** Stories show at most this many seconds of a video (server-enforced). */
export const MAX_VIDEO_SECONDS = 30;
/** Upload ceiling for a story video. */
export const MAX_VIDEO_BYTES = 50 * 1024 * 1024;
const POLL_QUESTION_MAX = 200;
const POLL_OPTION_MAX = 80;

/**
 * `class` is what the API stores and MUST be one of the eight names in
 * storyBackground.ts GRADIENT_MAP (the server rejects anything else).
 * `previewClass` renders the same gradient here without an inline style.
 */
export const GRADIENT_PRESETS = [
  { labelKey: 'creator.gradient_purple_blue', class: 'from-accent to-blue-500', previewClass: 'bg-linear-135 from-[#9333ea] to-[#3b82f6]' },
  { labelKey: 'creator.gradient_orange_pink', class: 'from-orange-500 to-pink-500', previewClass: 'bg-linear-135 from-[#f97316] to-[#ec4899]' },
  { labelKey: 'creator.gradient_green_teal', class: 'from-green-500 to-teal-500', previewClass: 'bg-linear-135 from-[#22c55e] to-[#14b8a6]' },
  { labelKey: 'creator.gradient_blue_indigo', class: 'from-blue-600 to-accent-gradient-end', previewClass: 'bg-linear-135 from-[#2563eb] to-[#6366f1]' },
  { labelKey: 'creator.gradient_red_yellow', class: 'from-red-500 to-yellow-500', previewClass: 'bg-linear-135 from-[#ef4444] to-[#eab308]' },
  { labelKey: 'creator.gradient_dark', class: 'from-gray-700 to-gray-900', previewClass: 'bg-linear-135 from-[#374151] to-[#111827]' },
  { labelKey: 'creator.gradient_pink_rose', class: 'from-pink-500 to-rose-400', previewClass: 'bg-linear-135 from-[#ec4899] to-[#fb7185]' },
  { labelKey: 'creator.gradient_cyan_blue', class: 'from-cyan-500 to-blue-500', previewClass: 'bg-linear-135 from-[#06b6d4] to-[#3b82f6]' },
] as const;

const FONT_STYLES = [
  { labelKey: 'creator.font_sans', family: 'sans-serif', className: 'font-sans' },
  { labelKey: 'creator.font_serif', family: 'serif', className: 'font-serif' },
  { labelKey: 'creator.font_mono', family: 'monospace', className: 'font-mono' },
] as const;

/** `textKey` is the starter text inserted into the story, in the member's language. */
export const STORY_TEMPLATES = [
  { labelKey: 'creator.template_ama', textKey: 'creator.template_ama_text', gradient: 0, font: 0 },
  { labelKey: 'creator.template_morning', textKey: 'creator.template_morning_text', gradient: 1, font: 1 },
  { labelKey: 'creator.template_grateful', textKey: 'creator.template_grateful_text', gradient: 2, font: 0 },
  { labelKey: 'creator.template_hot_take', textKey: 'creator.template_hot_take_text', gradient: 4, font: 2 },
  { labelKey: 'creator.template_reading', textKey: 'creator.template_reading_text', gradient: 5, font: 1 },
  { labelKey: 'creator.template_this_that', textKey: 'creator.template_this_that_text', gradient: 6, font: 0 },
  { labelKey: 'creator.template_unpopular', textKey: 'creator.template_unpopular_text', gradient: 3, font: 2 },
  { labelKey: 'creator.template_weekend', textKey: 'creator.template_weekend_text', gradient: 7, font: 0 },
] as const;

const IMAGE_FILTERS = [
  { labelKey: 'creator.filter_none', value: 'none', css: 'none' },
  { labelKey: 'creator.filter_warm', value: 'warm', css: 'sepia(0.3) saturate(1.4) brightness(1.1)' },
  { labelKey: 'creator.filter_cool', value: 'cool', css: 'saturate(0.8) hue-rotate(15deg) brightness(1.05)' },
  { labelKey: 'creator.filter_bw', value: 'bw', css: 'grayscale(1)' },
  { labelKey: 'creator.filter_vivid', value: 'vivid', css: 'saturate(1.8) contrast(1.1)' },
  { labelKey: 'creator.filter_fade', value: 'fade', css: 'contrast(0.85) brightness(1.15) saturate(0.7)' },
  { labelKey: 'creator.filter_drama', value: 'drama', css: 'contrast(1.3) brightness(0.9) saturate(1.2)' },
] as const;

const DRAW_COLORS = [
  { hex: '#ffffff', dotClass: 'bg-white', nameKey: 'creator.color_white' },
  { hex: '#000000', dotClass: 'bg-black', nameKey: 'creator.color_black' },
  { hex: '#ef4444', dotClass: 'bg-[#ef4444]', nameKey: 'creator.color_red' },
  { hex: '#3b82f6', dotClass: 'bg-[#3b82f6]', nameKey: 'creator.color_blue' },
  { hex: '#22c55e', dotClass: 'bg-[#22c55e]', nameKey: 'creator.color_green' },
  { hex: '#eab308', dotClass: 'bg-[#eab308]', nameKey: 'creator.color_yellow' },
  { hex: '#ec4899', dotClass: 'bg-[#ec4899]', nameKey: 'creator.color_pink' },
  { hex: '#8b5cf6', dotClass: 'bg-[#8b5cf6]', nameKey: 'creator.color_purple' },
] as const;

const BRUSH_SIZES = [
  { size: 3, dotClass: 'size-1.5', labelKey: 'creator.brush_small' },
  { size: 6, dotClass: 'size-2.5', labelKey: 'creator.brush_medium' },
  { size: 12, dotClass: 'size-4', labelKey: 'creator.brush_large' },
] as const;

/** Longest side of the drawing canvas. It always has the photo's own shape. */
const DRAW_CANVAS_MAX = 1440;

// Readable, solid controls on the black creator surface (no grey tertiary blobs).
const ROUND_ICON_BUTTON =
  'size-11 min-h-11 min-w-11 rounded-full bg-black/50 p-0 text-white backdrop-blur transition-colors hover:bg-black/70';
const PILL_OFF = 'bg-white/15 text-white hover:bg-white/25';
const PILL_ON = 'bg-white text-black';

// ─────────────────────────────────────────────────────────────────────────────
// Media helpers (exported for tests)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Size of the drawing canvas for a photo: the photo's own shape, longest side
 * at most DRAW_CANVAS_MAX. The preview shows the whole photo (as the viewer
 * does), and the canvas lies exactly over it, so a line lands where it was drawn.
 */
export function drawCanvasSize(imageWidth: number, imageHeight: number) {
  if (!imageWidth || !imageHeight) return { width: 1080, height: 1920 };
  const scale = Math.min(1, DRAW_CANVAS_MAX / Math.max(imageWidth, imageHeight));
  return { width: Math.round(imageWidth * scale), height: Math.round(imageHeight * scale) };
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Image failed to load'));
    img.src = src;
  });
}

/**
 * Bake the chosen filter and the drawing into the photo, at the photo's own
 * size, and return it as a JPEG ready to upload.
 */
export async function renderEditedPhoto(
  src: string,
  filterCss: string,
  drawing: HTMLCanvasElement | null,
): Promise<File> {
  const img = await loadImage(src);
  const width = img.naturalWidth || img.width;
  const height = img.naturalHeight || img.height;
  if (!width || !height) throw new Error('Image has no size');

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable');

  if (filterCss && filterCss !== 'none') ctx.filter = filterCss;
  ctx.drawImage(img, 0, 0, width, height);
  ctx.filter = 'none';

  if (drawing) {
    // The canvas has the photo's shape and covers all of it.
    ctx.drawImage(drawing, 0, 0, drawing.width, drawing.height, 0, 0, width, height);
  }

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not export photo'))), 'image/jpeg', 0.92);
  });
  return new File([blob], `story_${Date.now()}.jpg`, { type: 'image/jpeg' });
}

/**
 * Grab a poster frame (about half a second in) from a video, as a JPEG.
 * Resolves null rather than failing — a story without a poster still posts.
 */
export function captureVideoPoster(url: string, timeoutMs = 8000): Promise<File | null> {
  return new Promise((resolve) => {
    const video = document.createElement('video');
    let done = false;
    const finish = (file: File | null) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      video.onloadeddata = null;
      video.onseeked = null;
      video.onerror = null;
      resolve(file);
    };
    const timer = setTimeout(() => finish(null), timeoutMs);

    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    video.onloadeddata = () => {
      const half = Number.isFinite(video.duration) && video.duration > 0 ? video.duration / 2 : 0.5;
      video.currentTime = Math.min(0.5, half);
    };
    video.onseeked = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        const ctx = canvas.getContext('2d');
        if (!ctx || !canvas.width || !canvas.height) {
          finish(null);
          return;
        }
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        canvas.toBlob(
          (b) => finish(b ? new File([b], 'thumbnail.jpg', { type: 'image/jpeg' }) : null),
          'image/jpeg',
          0.85,
        );
      } catch {
        finish(null);
      }
    };
    video.onerror = () => finish(null);
    video.src = url;
  });
}

function isTypingTarget(target: EventTarget | null): target is HTMLElement {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

// ─────────────────────────────────────────────────────────────────────────────
// Component
// ─────────────────────────────────────────────────────────────────────────────

interface StoryCreatorProps {
  onClose: () => void;
  onCreated: () => void;
}

export function StoryCreator({ onClose, onCreated }: StoryCreatorProps) {
  const { t } = useTranslation('stories');
  const toast = useToast();
  const [mode, setMode] = useState<StoryMode>('text');
  const [isSubmitting, setIsSubmitting] = useState(false);
  // Inline confirmation panels. Never the app-wide useConfirm(): it renders
  // underneath full-screen modals and froze the page in the story viewer.
  const [confirmPanel, setConfirmPanel] = useState<null | 'discard' | 'empty_close_friends'>(null);

  // Photo mode state
  const [selectedImage, setSelectedImage] = useState<File | null>(null);
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  /** The previewed photo's own pixel size, for the preview box and drawing canvas. */
  const [imageSize, setImageSize] = useState<{ width: number; height: number } | null>(null);
  const [photoText, setPhotoText] = useState('');
  // The photo's description for screen-reader users (AWID report, point 6).
  const [photoAlt, setPhotoAlt] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Video mode state
  const [selectedVideo, setSelectedVideo] = useState<File | null>(null);
  const [videoPreview, setVideoPreview] = useState<string | null>(null);
  const [videoDuration, setVideoDuration] = useState<number>(0);
  const [videoThumbnail, setVideoThumbnail] = useState<File | null>(null);
  const videoInputRef = useRef<HTMLInputElement>(null);
  const videoUrlRef = useRef<string | null>(null);

  // Camera capture state
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraStream, setCameraStream] = useState<MediaStream | null>(null);
  const [cameraFacing, setCameraFacing] = useState<'user' | 'environment'>('user');
  const [isRecording, setIsRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const cameraVideoRef = useRef<HTMLVideoElement>(null);
  const cameraCanvasRef = useRef<HTMLCanvasElement>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const recordedBytesRef = useRef(0);
  const recordStartRef = useRef(0);
  const recordTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  // Image filter state
  const [imageFilter, setImageFilter] = useState('none');

  // Drawing state
  const [isDrawing, setIsDrawing] = useState(false);
  const [drawingActive, setDrawingActive] = useState(false);
  const [hasDrawing, setHasDrawing] = useState(false);
  const [drawColor, setDrawColor] = useState<string>(DRAW_COLORS[0].hex);
  const [drawSize, setDrawSize] = useState<number>(BRUSH_SIZES[1].size);
  const drawCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawCtxRef = useRef<CanvasRenderingContext2D | null>(null);

  // Audience selection
  const [audience, setAudience] = useState<Audience>('everyone');
  const [closeFriendsCount, setCloseFriendsCount] = useState<number | null>(null);
  const [closeFriendsOpen, setCloseFriendsOpen] = useState(false);

  // Text mode state
  const [textContent, setTextContent] = useState('');
  const [selectedGradient, setSelectedGradient] = useState(0);
  const [selectedFont, setSelectedFont] = useState(0);

  // Poll mode state
  const [pollQuestion, setPollQuestion] = useState('');
  const [pollOptions, setPollOptions] = useState(['', '']);
  const [pollGradient, setPollGradient] = useState(3);

  const hasContent = Boolean(
    textContent.trim()
      || selectedImage
      || selectedVideo
      || isRecording
      || photoText.trim()
      || hasDrawing
      || pollQuestion.trim()
      || pollOptions.some((o) => o.trim()),
  );

  // ── Video URL bookkeeping ─────────────────────────────────────────────────

  const replaceVideoUrl = useCallback((url: string | null) => {
    if (videoUrlRef.current && videoUrlRef.current !== url) {
      URL.revokeObjectURL(videoUrlRef.current);
    }
    videoUrlRef.current = url;
    setVideoPreview(url);
  }, []);

  const resetVideo = useCallback(() => {
    replaceVideoUrl(null);
    setSelectedVideo(null);
    setVideoDuration(0);
    setVideoThumbnail(null);
  }, [replaceVideoUrl]);

  /** Show a video and prepare its poster frame for upload. */
  const loadVideo = useCallback((file: File, knownDuration?: number) => {
    const url = URL.createObjectURL(file);
    replaceVideoUrl(url);
    setSelectedVideo(file);
    setVideoThumbnail(null);
    setVideoDuration(knownDuration ?? 0);

    if (knownDuration === undefined) {
      const probe = document.createElement('video');
      probe.preload = 'metadata';
      probe.onloadedmetadata = () => {
        if (videoUrlRef.current === url && Number.isFinite(probe.duration)) {
          setVideoDuration(probe.duration);
        }
      };
      probe.src = url;
    }

    void captureVideoPoster(url).then((poster) => {
      if (videoUrlRef.current === url) setVideoThumbnail(poster);
    });
  }, [replaceVideoUrl]);

  // Handle image selection
  const handleImageSelect = useCallback(async (e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.target;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;

    if (!file.type.startsWith('image/')) {
      toast.error(t('creator.error_image_type'));
      return;
    }

    if (file.size > 10 * 1024 * 1024) {
      toast.error(t('creator.error_image_size'));
      return;
    }

    try {
      const compressed = await compressImage(file, 1080, 0.85);
      setSelectedImage(compressed);

      const reader = new FileReader();
      reader.onload = (ev) => setImagePreview(ev.target?.result as string);
      reader.readAsDataURL(compressed);
    } catch (err) {
      logError('Failed to process image', err);
      toast.error(t('creator.error_process'));
    }
  }, [toast, t]);

  // Handle video selection
  const handleVideoSelect = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.target;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;

    if (!file.type.startsWith('video/')) {
      toast.error(t('creator.error_video_type'));
      return;
    }

    if (file.size > MAX_VIDEO_BYTES) {
      toast.error(t('creator.error_video_size'));
      return;
    }

    loadVideo(file);
  }, [toast, t, loadVideo]);

  // ── Camera ────────────────────────────────────────────────────────────────

  const clearRecordTimer = useCallback(() => {
    if (recordTimerRef.current) {
      clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
  }, []);

  const startCamera = useCallback(async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: cameraFacing, width: { ideal: 1080 }, height: { ideal: 1920 } },
        audio: mode === 'video',
      });
      streamRef.current = stream;
      setCameraStream(stream);
      setCameraActive(true);
      if (cameraVideoRef.current) {
        cameraVideoRef.current.srcObject = stream;
      }
    } catch (err) {
      logError('Camera access failed', err);
      const error = err as { name?: string };
      if (error.name === 'NotAllowedError' || error.name === 'PermissionDeniedError') {
        toast.error(t('creator.error_camera_permission'));
      } else if (error.name === 'NotFoundError' || error.name === 'DevicesNotFoundError') {
        toast.error(t('creator.error_camera_not_found'));
      } else {
        toast.error(t('creator.error_camera'));
      }
    }
  }, [cameraFacing, mode, toast, t]);

  /** Turn the camera off. A recording in progress is abandoned. */
  const stopCamera = useCallback(() => {
    clearRecordTimer();
    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state === 'recording') {
      recorder.onstop = null;
      recorder.stop();
    }
    mediaRecorderRef.current = null;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    setCameraStream(null);
    setCameraActive(false);
    setIsRecording(false);
    setRecordSeconds(0);
  }, [clearRecordTimer]);

  // The <video> only mounts after cameraActive flips true, so startCamera's
  // synchronous ref assignment misses it — attach the stream once it exists.
  useEffect(() => {
    const video = cameraVideoRef.current;
    if (cameraActive && cameraStream && video && video.srcObject !== cameraStream) {
      video.srcObject = cameraStream;
      video.play().catch(() => {
        // Autoplay is already requested via the autoPlay attribute; a rejected
        // play() here (e.g. transient AbortError) resolves on user interaction.
      });
    }
  }, [cameraActive, cameraStream, mode]);

  const flipCamera = useCallback(() => {
    // Keep cameraActive true so the facing-change effect restarts the stream.
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    setCameraStream(null);
    setCameraFacing((prev) => (prev === 'user' ? 'environment' : 'user'));
  }, []);

  // Restart camera when facing changes
  useEffect(() => {
    if (cameraActive && !cameraStream) {
      startCamera();
    }
  }, [cameraFacing]); // eslint-disable-line react-hooks/exhaustive-deps -- restart camera on facing change; startCamera excluded to avoid loop

  // Release the camera and any video preview URL when the creator goes away.
  useEffect(() => {
    return () => {
      if (recordTimerRef.current) clearInterval(recordTimerRef.current);
      const recorder = mediaRecorderRef.current;
      if (recorder && recorder.state === 'recording') {
        recorder.onstop = null;
        recorder.stop();
      }
      streamRef.current?.getTracks().forEach((track) => track.stop());
      if (videoUrlRef.current) URL.revokeObjectURL(videoUrlRef.current);
    };
  }, []);

  const capturePhoto = useCallback(() => {
    if (!cameraVideoRef.current || !cameraCanvasRef.current) return;

    const video = cameraVideoRef.current;
    const canvas = cameraCanvasRef.current;
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // Mirror if front camera
    if (cameraFacing === 'user') {
      ctx.translate(canvas.width, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(video, 0, 0);

    canvas.toBlob(
      (blob) => {
        if (!blob) return;
        const file = new File([blob], `camera_${Date.now()}.jpg`, { type: 'image/jpeg' });
        setSelectedImage(file);
        setImagePreview(canvas.toDataURL('image/jpeg', 0.9));
        stopCamera();
      },
      'image/jpeg',
      0.9,
    );
  }, [cameraFacing, stopCamera]);

  const stopRecording = useCallback(() => {
    clearRecordTimer();
    if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
      mediaRecorderRef.current.stop();
    }
    setIsRecording(false);
  }, [clearRecordTimer]);

  const startRecording = useCallback(() => {
    if (!cameraStream) return;

    recordedChunksRef.current = [];
    recordedBytesRef.current = 0;
    // iOS Safari records mp4 and throws on webm mime types — probe for the
    // first container the browser actually supports.
    const supportedMimeType = [
      'video/webm;codecs=vp9',
      'video/webm;codecs=vp8',
      'video/webm',
      'video/mp4',
    ].find((m) => MediaRecorder.isTypeSupported(m));
    const recorder = supportedMimeType
      ? new MediaRecorder(cameraStream, { mimeType: supportedMimeType })
      : new MediaRecorder(cameraStream);
    const isMp4 = (supportedMimeType ?? recorder.mimeType).includes('mp4');
    const containerType = isMp4 ? 'video/mp4' : 'video/webm';
    const containerExt = isMp4 ? 'mp4' : 'webm';

    recorder.ondataavailable = (e) => {
      if (e.data.size <= 0) return;
      recordedChunksRef.current.push(e.data);
      recordedBytesRef.current += e.data.size;
      // Stop before the file outgrows what the server accepts.
      if (recordedBytesRef.current >= MAX_VIDEO_BYTES * 0.95 && recorder.state === 'recording') {
        toast.info(t('creator.recording_size_limit'));
        stopRecording();
      }
    };

    recorder.onstop = () => {
      const elapsed = (Date.now() - recordStartRef.current) / 1000;
      const blob = new Blob(recordedChunksRef.current, { type: containerType });
      recordedChunksRef.current = [];
      stopCamera();
      if (blob.size > MAX_VIDEO_BYTES) {
        toast.error(t('creator.error_video_size'));
        return;
      }
      const file = new File([blob], `recording_${Date.now()}.${containerExt}`, { type: containerType });
      // MediaRecorder webm files often report an infinite duration, so use the
      // time we actually recorded.
      loadVideo(file, Math.min(elapsed, MAX_VIDEO_SECONDS));
    };

    mediaRecorderRef.current = recorder;
    recordStartRef.current = Date.now();
    // A timeslice delivers data every second, so the size check runs as we go.
    recorder.start(1000);
    setIsRecording(true);
    setRecordSeconds(0);
    clearRecordTimer();
    recordTimerRef.current = setInterval(() => {
      const elapsed = Math.floor((Date.now() - recordStartRef.current) / 1000);
      setRecordSeconds(elapsed);
      if (elapsed >= MAX_VIDEO_SECONDS) {
        toast.info(t('creator.recording_limit_reached', { seconds: MAX_VIDEO_SECONDS }));
        stopRecording();
      }
    }, 250);
  }, [cameraStream, clearRecordTimer, stopCamera, stopRecording, toast, t, loadVideo]);

  // ── Drawing ───────────────────────────────────────────────────────────────

  const activeFilterCss = IMAGE_FILTERS.find((f) => f.value === imageFilter)?.css ?? 'none';

  const initDrawCanvas = useCallback((canvas: HTMLCanvasElement | null) => {
    if (!canvas) return;
    drawCanvasRef.current = canvas;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      drawCtxRef.current = ctx;
    }
  }, []);

  /** Pointer position in the canvas's own pixels (it is drawn scaled down). */
  const canvasPoint = (e: React.PointerEvent) => {
    const canvas = drawCanvasRef.current;
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const scaleX = canvas && rect.width ? canvas.width / rect.width : 1;
    const scaleY = canvas && rect.height ? canvas.height / rect.height : scaleX;
    return { x: (e.clientX - rect.left) * scaleX, y: (e.clientY - rect.top) * scaleY, scale: scaleX };
  };

  const handleDrawStart = useCallback((e: React.PointerEvent) => {
    if (!drawingActive || !drawCtxRef.current) return;
    setIsDrawing(true);
    const { x, y, scale } = canvasPoint(e);
    const ctx = drawCtxRef.current;
    // Resizing the canvas to the photo resets its pen settings, so set them each stroke.
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.strokeStyle = drawColor;
    ctx.lineWidth = drawSize * scale;
  }, [drawingActive, drawColor, drawSize]);

  const handleDrawMove = useCallback((e: React.PointerEvent) => {
    if (!isDrawing || !drawCtxRef.current) return;
    const { x, y } = canvasPoint(e);
    drawCtxRef.current.lineTo(x, y);
    drawCtxRef.current.stroke();
    setHasDrawing(true);
  }, [isDrawing]);

  const handleDrawEnd = useCallback(() => {
    setIsDrawing(false);
  }, []);

  const clearDrawing = useCallback(() => {
    if (drawCanvasRef.current && drawCtxRef.current) {
      drawCtxRef.current.clearRect(0, 0, drawCanvasRef.current.width, drawCanvasRef.current.height);
    }
    setHasDrawing(false);
  }, []);

  // ── Poll options ──────────────────────────────────────────────────────────

  const addPollOption = () => {
    if (pollOptions.length < 4) {
      setPollOptions([...pollOptions, '']);
    }
  };

  const removePollOption = (index: number) => {
    if (pollOptions.length > 2) {
      setPollOptions(pollOptions.filter((_, i) => i !== index));
    }
  };

  const updatePollOption = (index: number, value: string) => {
    const newOptions = [...pollOptions];
    newOptions[index] = value;
    setPollOptions(newOptions);
  };

  // ── Audience ──────────────────────────────────────────────────────────────

  const refreshCloseFriendsCount = useCallback(async () => {
    try {
      const res = await api.get<CloseFriend[]>('/v2/stories/close-friends');
      if (res?.success) {
        setCloseFriendsCount(Array.isArray(res.data) ? res.data.length : 0);
      }
    } catch (err) {
      logError('Failed to load close friends count', err);
    }
  }, []);

  const chooseAudience = (key: Audience) => {
    setAudience(key);
    if (key === 'close_friends' && closeFriendsCount === null) {
      void refreshCloseFriendsCount();
    }
  };

  // ── Closing ───────────────────────────────────────────────────────────────

  const closeNow = useCallback(() => {
    stopCamera();
    resetVideo();
    onClose();
  }, [stopCamera, resetVideo, onClose]);

  /** Close, but ask first if the member would lose work. */
  const requestClose = useCallback(() => {
    if (isSubmitting) return;
    if (hasContent) {
      setConfirmPanel('discard');
      return;
    }
    closeNow();
  }, [isSubmitting, hasContent, closeNow]);

  const requestCloseRef = useRef(requestClose);
  useEffect(() => {
    requestCloseRef.current = requestClose;
  }, [requestClose]);

  // Escape: dismiss an open confirmation first; never close mid-typing.
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (closeFriendsOpen) return; // the close-friends dialog handles its own Escape
      e.preventDefault();
      if (confirmPanel) {
        e.stopPropagation();
        setConfirmPanel(null);
        return;
      }
      if (isTypingTarget(e.target)) {
        // Leave the field instead; a second Escape then offers to close.
        e.target.blur();
        return;
      }
      requestCloseRef.current();
    };
    document.addEventListener('keydown', handleKeyDown, true);
    return () => document.removeEventListener('keydown', handleKeyDown, true);
  }, [closeFriendsOpen, confirmPanel]);

  // ── Submit ────────────────────────────────────────────────────────────────

  const handleSubmit = async (options: { allowEmptyCloseFriends?: boolean } = {}) => {
    if (isSubmitting) return;

    // Validation
    if (mode === 'photo' && !selectedImage) {
      toast.error(t('creator.error_select_image'));
      return;
    }
    if (mode === 'video' && !selectedVideo) {
      toast.error(t('creator.error_select_video'));
      return;
    }
    if (mode === 'text' && !textContent.trim()) {
      toast.error(t('creator.error_enter_text'));
      return;
    }
    if (mode === 'poll') {
      if (!pollQuestion.trim()) {
        toast.error(t('creator.error_poll_question'));
        return;
      }
      const filledOptions = pollOptions.filter((o) => o.trim());
      if (filledOptions.length < 2) {
        toast.error(t('creator.error_poll_options'));
        return;
      }
    }

    // A close-friends story with nobody on the list is seen by nobody else.
    if (audience === 'close_friends' && closeFriendsCount === 0 && !options.allowEmptyCloseFriends) {
      setConfirmPanel('empty_close_friends');
      return;
    }
    setConfirmPanel(null);

    setIsSubmitting(true);

    try {
      let response: { success: boolean; error?: string } | undefined;

      if (mode === 'photo') {
        // Bake the filter and drawing into the upload; a plain photo goes as-is.
        let media: File = selectedImage!;
        if ((imageFilter !== 'none' || hasDrawing) && imagePreview) {
          media = await renderEditedPhoto(imagePreview, activeFilterCss, hasDrawing ? drawCanvasRef.current : null);
        }
        const formData = new FormData();
        formData.append('media_type', 'image');
        formData.append('media', media);
        if (photoText.trim()) {
          formData.append('text_content', photoText.trim());
        }
        if (photoAlt.trim()) {
          formData.append('media_alt', photoAlt.trim());
        }
        formData.append('duration', '5');
        formData.append('audience', audience);

        response = await api.upload('/v2/stories', formData);
      } else if (mode === 'video') {
        const formData = new FormData();
        formData.append('media_type', 'video');
        formData.append('media', selectedVideo!);
        if (videoThumbnail) {
          formData.append('thumbnail', videoThumbnail);
        }
        if (videoDuration > 0 && Number.isFinite(videoDuration)) {
          formData.append('video_duration', String(videoDuration));
        }
        formData.append('duration', String(Math.min(Math.ceil(videoDuration || 10), MAX_VIDEO_SECONDS)));
        formData.append('audience', audience);

        response = await api.upload('/v2/stories', formData);
      } else if (mode === 'text') {
        const gradient = GRADIENT_PRESETS[selectedGradient] ?? GRADIENT_PRESETS[0];
        const font = FONT_STYLES[selectedFont] ?? FONT_STYLES[0];

        response = await api.post('/v2/stories', {
          media_type: 'text',
          text_content: textContent.trim(),
          background_gradient: gradient.class,
          text_style: { fontFamily: font.family },
          duration: 5,
          audience,
        });
      } else {
        const gradient = GRADIENT_PRESETS[pollGradient] ?? GRADIENT_PRESETS[0];
        const filledOptions = pollOptions.filter((o) => o.trim());

        response = await api.post('/v2/stories', {
          media_type: 'poll',
          poll_question: pollQuestion.trim(),
          poll_options: filledOptions,
          background_gradient: gradient.class,
          duration: 10,
          audience,
        });
      }

      if (!response?.success) {
        throw new Error(response?.error || t('creator.error_create'));
      }

      toast.success(t('creator.success'));
      stopCamera();
      resetVideo();
      onCreated();
    } catch (err) {
      logError('Failed to create story', err);
      toast.error(err instanceof Error && err.message ? err.message : t('creator.error_create'));
    } finally {
      setIsSubmitting(false);
    }
  };

  // ── Discard / mode switching ──────────────────────────────────────────────

  const resetPhoto = () => {
    setSelectedImage(null);
    setImagePreview(null);
    setImageSize(null);
    setPhotoText('');
    setPhotoAlt('');
    setImageFilter('none');
    setDrawingActive(false);
    clearDrawing();
  };

  const handleDiscard = () => {
    if (mode === 'photo' && selectedImage) {
      resetPhoto();
      return;
    }
    if (mode === 'video' && selectedVideo) {
      resetVideo();
      return;
    }
    requestClose();
  };

  const changeMode = (next: StoryMode) => {
    if (next === mode) return;
    // The camera was opened for the old mode (a photo stream has no sound), so
    // turn it off; the member reopens it in the new mode.
    if (cameraActive || cameraStream) stopCamera();
    setDrawingActive(false);
    setMode(next);
  };

  const textPreviewGradient = GRADIENT_PRESETS[selectedGradient] ?? GRADIENT_PRESETS[0];
  const pollPreviewGradient = GRADIENT_PRESETS[pollGradient] ?? GRADIENT_PRESETS[0];
  const textPreviewFont = FONT_STYLES[selectedFont] ?? FONT_STYLES[0];
  const secondsLeft = Math.max(0, MAX_VIDEO_SECONDS - recordSeconds);

  const renderCameraButtons = (shutter: React.ReactNode) => (
    <div className="absolute bottom-6 left-0 right-0 flex items-center justify-center gap-8">
      <Button
        isIconOnly
        variant="ghost"
        className={ROUND_ICON_BUTTON}
        onPress={flipCamera}
        aria-label={t('creator.flip_camera')}
      >
        <SwitchCamera className="h-5 w-5" aria-hidden="true" />
      </Button>
      {shutter}
      <Button
        isIconOnly
        variant="ghost"
        className={ROUND_ICON_BUTTON}
        onPress={stopCamera}
        aria-label={t('creator.close_camera')}
      >
        <X className="h-5 w-5" aria-hidden="true" />
      </Button>
    </div>
  );

  const renderPickChoices = (
    cameraLabel: string,
    cameraTitle: string,
    CameraIcon: typeof Camera,
    galleryLabel: string,
    onGallery: () => void,
  ) => (
    <div className="flex w-full max-w-sm flex-col items-center gap-4">
      <Button
        variant="ghost"
        onPress={startCamera}
        className="flex min-h-[180px] w-full cursor-pointer flex-col items-center gap-4 rounded-2xl border-2 border-dashed border-white/40 p-10 text-white transition-colors hover:border-white/70 hover:bg-white/5"
        aria-label={cameraLabel}
      >
        <div className="flex h-16 w-16 items-center justify-center rounded-full bg-white/15">
          <CameraIcon className="h-8 w-8 text-white" aria-hidden="true" />
        </div>
        <div className="text-center">
          <p className="font-medium text-white">{cameraTitle}</p>
          <p className="mt-1 text-sm text-white/80">{t('creator.use_your_camera')}</p>
        </div>
      </Button>
      <div className="text-xs uppercase tracking-wider text-white/80">{t('creator.or_divider')}</div>
      <Button
        variant="ghost"
        onPress={onGallery}
        className="flex min-h-[148px] w-full cursor-pointer flex-col items-center gap-3 rounded-2xl border-2 border-dashed border-white/40 p-8 text-white transition-colors hover:border-white/70 hover:bg-white/5"
        aria-label={galleryLabel}
      >
        <div className="flex h-12 w-12 items-center justify-center rounded-full bg-white/15">
          <ImagePlus className="h-6 w-6 text-white" aria-hidden="true" />
        </div>
        <p className="text-sm text-white/90">{t('creator.choose_from_gallery')}</p>
      </Button>
    </div>
  );

  const renderGradientPicker = (selected: number, onSelect: (idx: number) => void) => (
    <div>
      <p className="mb-2 text-xs uppercase tracking-wider text-white/80">{t('creator.background_label')}</p>
      <div className="flex flex-wrap gap-1">
        {GRADIENT_PRESETS.map((g, idx) => (
          <Button
            key={g.labelKey}
            isIconOnly
            variant="ghost"
            onPress={() => onSelect(idx)}
            className="size-11 min-h-11 min-w-11 rounded-full p-0 hover:bg-white/10"
            aria-label={t(g.labelKey)}
            aria-pressed={selected === idx}
          >
            <span
              aria-hidden="true"
              className={`block size-8 rounded-full ${g.previewClass} ${
                selected === idx ? 'ring-2 ring-white ring-offset-2 ring-offset-black' : ''
              }`}
            />
          </Button>
        ))}
      </div>
    </div>
  );

  return (
    <Modal
      isOpen
      onClose={requestClose}
      isDismissable={false}
      isKeyboardDismissDisabled
      size="full"
      backdrop="opaque"
      hideCloseButton
      classNames={{
        base: 'h-dvh max-h-dvh border-0 bg-black p-0 text-white shadow-none',
        backdrop: 'bg-black',
        body: 'p-0',
        wrapper: 'p-0',
      }}
    >
      <ModalContent aria-label={t('creator.title')}>
        <ModalBody className="relative flex h-dvh flex-col overflow-hidden">
      {/* Header */}
      <div className="z-10 flex items-center justify-between px-4 py-3">
        <Button
          isIconOnly
          variant="ghost"
          className={ROUND_ICON_BUTTON}
          onPress={requestClose}
          aria-label={t('creator.close')}
        >
          <X className="h-5 w-5" aria-hidden="true" />
        </Button>

        <h2 className="text-lg font-semibold text-white">{t('creator.title')}</h2>

        <div className="w-11" aria-hidden="true" /> {/* Spacer for centering */}
      </div>

      {/* Mode tabs */}
      <div className="flex items-center gap-1 overflow-x-auto px-4 pb-3">
        {([
          { key: 'photo' as StoryMode, icon: Camera, label: t('creator.mode_photo') },
          { key: 'video' as StoryMode, icon: Video, label: t('creator.mode_video') },
          { key: 'text' as StoryMode, icon: Type, label: t('creator.mode_text') },
          { key: 'poll' as StoryMode, icon: BarChart3, label: t('creator.mode_poll') },
        ]).map(({ key, icon: Icon, label }) => (
          <Button
            key={key}
            variant="ghost"
            onPress={() => changeMode(key)}
            className={`flex min-h-11 shrink-0 items-center gap-1.5 rounded-full px-4 py-2 text-sm font-medium transition-all ${
              mode === key ? PILL_ON : PILL_OFF
            }`}
            aria-label={t('creator.mode_aria', { mode: label })}
            aria-pressed={mode === key}
          >
            <Icon className="h-4 w-4" aria-hidden="true" />
            {label}
          </Button>
        ))}
      </div>

      {/* Content area */}
      <div className="flex-1 overflow-y-auto">
        {/* Photo Mode */}
        {mode === 'photo' && (
          <div className="flex min-h-full flex-col items-center justify-center gap-4 px-4 py-2">
            {imagePreview ? (
              <>
                <div
                  className="relative max-w-full shrink-0 overflow-hidden rounded-2xl bg-black"
                  // Dynamic: the box takes the photo's own shape, so the whole
                  // photo shows (as in the viewer) and the drawing lines up.
                  style={{
                    aspectRatio: imageSize ? `${imageSize.width} / ${imageSize.height}` : '9 / 16',
                    width: `min(24rem, calc(60vh * ${imageSize ? imageSize.width / imageSize.height : 9 / 16}))`,
                  }}
                >
                  <img
                    src={imagePreview}
                    alt={t('creator.preview_alt')}
                    onLoad={(e) => {
                      const el = e.currentTarget;
                      if (el.naturalWidth && el.naturalHeight) setImageSize({ width: el.naturalWidth, height: el.naturalHeight });
                    }}
                    className="h-full w-full object-contain"
                    // Dynamic: the same CSS filter string is baked into the upload.
                    style={{ filter: activeFilterCss }}
                  />
                  {/* Drawing canvas overlay */}
                  <canvas
                    ref={initDrawCanvas}
                    width={drawCanvasSize(imageSize?.width ?? 0, imageSize?.height ?? 0).width}
                    height={drawCanvasSize(imageSize?.width ?? 0, imageSize?.height ?? 0).height}
                    data-testid="story-draw-canvas"
                    className={`absolute inset-0 h-full w-full touch-none ${drawingActive ? 'z-20 cursor-crosshair' : 'pointer-events-none z-10'}`}
                    onPointerDown={handleDrawStart}
                    onPointerMove={handleDrawMove}
                    onPointerUp={handleDrawEnd}
                    onPointerLeave={handleDrawEnd}
                  />
                  {/* Drawing toolbar */}
                  <div className="absolute right-3 top-3 z-30 flex flex-col gap-2">
                    <Button
                      isIconOnly
                      variant="ghost"
                      className={drawingActive
                        ? 'size-11 min-h-11 min-w-11 rounded-full bg-white p-0 text-black hover:bg-white/90'
                        : ROUND_ICON_BUTTON}
                      onPress={() => setDrawingActive(!drawingActive)}
                      aria-label={t('creator.draw_toggle')}
                      aria-pressed={drawingActive}
                    >
                      <Pencil className="h-4 w-4" aria-hidden="true" />
                    </Button>
                    {drawingActive && (
                      <Button
                        isIconOnly
                        variant="ghost"
                        className={ROUND_ICON_BUTTON}
                        onPress={clearDrawing}
                        aria-label={t('creator.draw_clear')}
                      >
                        <Eraser className="h-4 w-4" aria-hidden="true" />
                      </Button>
                    )}
                  </div>
                  {/* Text overlay input */}
                  {/* Lets the pen through: only the text box takes clicks, and not while drawing. */}
                  <div className="pointer-events-none absolute bottom-0 left-0 right-0 z-30 bg-gradient-to-t from-black/70 to-transparent p-4">
                    <Input
                      fullWidth
className={drawingActive ? 'pointer-events-none opacity-60' : 'pointer-events-auto'}
                      value={photoText}
                      onValueChange={setPhotoText}
                      placeholder={t('creator.text_overlay')}
                      aria-label={t('creator.text_overlay')}
                      variant="secondary"
                      size="sm"
                      classNames={{
                        input: 'text-white placeholder:text-white/75',
                        inputWrapper: 'border-white/40 bg-black/40 backdrop-blur',
                      }}
                      maxLength={200}
                    />
                  </div>
                </div>
                {/* Pen colours and sizes — under the photo so every target is 44px */}
                {drawingActive && (
                  <div className="flex w-full max-w-sm flex-col items-center gap-1 rounded-2xl bg-white/10 p-1">
                    <div className="flex flex-wrap justify-center">
                      {DRAW_COLORS.map((c) => (
                        <Button
                          key={c.hex}
                          isIconOnly
                          variant="ghost"
                          onPress={() => setDrawColor(c.hex)}
                          className="size-11 min-h-11 min-w-11 rounded-full p-0 hover:bg-white/10"
                          aria-label={t('creator.draw_color', { color: t(c.nameKey) })}
                          aria-pressed={drawColor === c.hex}
                        >
                          <span
                            aria-hidden="true"
                            className={`block size-6 rounded-full border border-white/60 ${c.dotClass} ${
                              drawColor === c.hex ? 'ring-2 ring-white ring-offset-2 ring-offset-black' : ''
                            }`}
                          />
                        </Button>
                      ))}
                    </div>
                    <div className="flex justify-center gap-1">
                      {BRUSH_SIZES.map((b) => (
                        <Button
                          key={b.size}
                          isIconOnly
                          variant="ghost"
                          onPress={() => setDrawSize(b.size)}
                          className={`size-11 min-h-11 min-w-11 rounded-full p-0 ${
                            drawSize === b.size ? 'bg-white/30' : 'hover:bg-white/10'
                          }`}
                          aria-label={t(b.labelKey)}
                          aria-pressed={drawSize === b.size}
                        >
                          <span aria-hidden="true" className={`block rounded-full bg-white ${b.dotClass}`} />
                        </Button>
                      ))}
                    </div>
                  </div>
                )}
                {/* What the photo shows, for screen-reader users (AWID report, point 6) */}
                <div className="w-full max-w-sm">
                  <Input
                    fullWidth
value={photoAlt}
                    onValueChange={setPhotoAlt}
                    label={t('creator.photo_alt_label')}
                    aria-label={t('creator.photo_alt_label')}
                    variant="secondary"
                    size="sm"
                    classNames={{
                      label: 'text-white/90',
                      input: 'text-white placeholder:text-white/75',
                      inputWrapper: 'border-white/40 bg-white/10',
                    }}
                    maxLength={255}
                  />
                </div>
                {/* Image filters */}
                <div className="w-full max-w-sm">
                  <p className="mb-2 text-xs uppercase tracking-wider text-white/80">{t('creator.filter_label')}</p>
                  <div className="flex gap-2 overflow-x-auto pb-1">
                    {IMAGE_FILTERS.map((f) => (
                      <Button
                        key={f.value}
                        variant="ghost"
                        onPress={() => setImageFilter(f.value)}
                        className="flex min-h-[76px] flex-shrink-0 flex-col items-center gap-1 p-0 text-white hover:bg-white/10"
                        aria-label={t('creator.filter_aria', { filter: t(f.labelKey) })}
                        aria-pressed={imageFilter === f.value}
                      >
                        <div
                          className={`h-14 w-14 overflow-hidden rounded-lg border-2 transition-all ${
                            imageFilter === f.value ? 'border-white' : 'border-transparent opacity-75'
                          }`}
                        >
                          <img
                            src={imagePreview ?? ''}
                            alt=""
                            className="h-full w-full object-cover"
                            style={{ filter: f.css }}
                          />
                        </div>
                        <span className="text-[11px] text-white">{t(f.labelKey)}</span>
                      </Button>
                    ))}
                  </div>
                </div>
              </>
            ) : cameraActive ? (
              <div className="relative aspect-[9/16] w-full max-w-sm overflow-hidden rounded-2xl bg-black">
                <video
                  ref={cameraVideoRef}
                  autoPlay
                  playsInline
                  muted
                  className={`h-full w-full object-cover ${cameraFacing === 'user' ? '-scale-x-100' : ''}`}
                />
                <canvas ref={cameraCanvasRef} className="hidden" />
                {renderCameraButtons(
                  <Button
                    isIconOnly
                    variant="ghost"
                    className="h-16 w-16 min-w-0 rounded-full border-4 border-white bg-white/25 transition-colors hover:bg-white/40 active:scale-90"
                    onPress={capturePhoto}
                    aria-label={t('creator.capture')}
                  />,
                )}
              </div>
            ) : (
              renderPickChoices(
                t('creator.open_camera'),
                t('creator.take_photo_title'),
                Camera,
                t('creator.select_image'),
                () => fileInputRef.current?.click(),
              )
            )}
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              onChange={handleImageSelect}
              className="hidden"
              aria-label={t('creator.choose_image_file')}
            />
          </div>
        )}

        {/* Video Mode */}
        {mode === 'video' && (
          <div className="flex min-h-full flex-col items-center justify-center gap-4 px-4 py-2">
            {videoPreview ? (
              <div className="relative aspect-[9/16] w-full max-w-sm overflow-hidden rounded-2xl bg-black">
                <video
                  src={videoPreview}
                  className="h-full w-full object-cover"
                  controls
                  muted
                  playsInline
                />
                {videoDuration > 0 && (
                  <div className="absolute right-3 top-3 rounded-full bg-black/70 px-2.5 py-1 text-xs font-medium text-white backdrop-blur">
                    {t('creator.video_duration_seconds', { count: Math.round(videoDuration) })}
                  </div>
                )}
                {videoDuration > MAX_VIDEO_SECONDS && (
                  <div
                    className="absolute bottom-16 left-3 right-3 flex items-start gap-2 rounded-lg bg-red-700 px-3 py-2 text-xs text-white"
                    role="status"
                  >
                    <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>{t('creator.videos_trimmed_notice', { seconds: MAX_VIDEO_SECONDS })}</span>
                  </div>
                )}
              </div>
            ) : cameraActive ? (
              <div className="relative aspect-[9/16] w-full max-w-sm overflow-hidden rounded-2xl bg-black">
                <video
                  ref={cameraVideoRef}
                  autoPlay
                  playsInline
                  muted
                  className={`h-full w-full object-cover ${cameraFacing === 'user' ? '-scale-x-100' : ''}`}
                />
                {isRecording ? (
                  <div className="absolute left-4 top-4 flex items-center gap-2 rounded-full bg-black/60 px-3 py-1.5">
                    <div className="h-3 w-3 animate-pulse rounded-full bg-red-500" aria-hidden="true" />
                    <span className="text-sm font-medium text-white">{t('creator.recording_indicator')}</span>
                    <span className="text-sm font-semibold tabular-nums text-white" data-testid="recording-countdown">
                      {t('creator.recording_time_left', { seconds: secondsLeft })}
                    </span>
                  </div>
                ) : (
                  <div className="absolute left-4 top-4 rounded-full bg-black/60 px-3 py-1.5 text-sm text-white">
                    {t('creator.recording_max_hint', { seconds: MAX_VIDEO_SECONDS })}
                  </div>
                )}
                {renderCameraButtons(
                  isRecording ? (
                    <Button
                      isIconOnly
                      variant="ghost"
                      className="h-16 w-16 min-w-0 rounded-full border-4 border-red-500 bg-red-500/30 transition-colors hover:bg-red-500/50"
                      onPress={stopRecording}
                      aria-label={t('creator.stop_recording')}
                    >
                      <Square className="h-6 w-6 fill-white text-white" aria-hidden="true" />
                    </Button>
                  ) : (
                    <Button
                      isIconOnly
                      variant="ghost"
                      className="h-16 w-16 min-w-0 rounded-full border-4 border-red-500 bg-red-500/20 transition-colors hover:bg-red-500/40"
                      onPress={startRecording}
                      aria-label={t('creator.start_recording')}
                    >
                      <Circle className="h-6 w-6 fill-red-500 text-[var(--color-error)]" aria-hidden="true" />
                    </Button>
                  ),
                )}
              </div>
            ) : (
              renderPickChoices(
                t('creator.record_video'),
                t('creator.record_video_title'),
                Video,
                t('creator.select_video'),
                () => videoInputRef.current?.click(),
              )
            )}
            <input
              ref={videoInputRef}
              type="file"
              accept="video/mp4,video/webm,video/ogg,video/quicktime"
              onChange={handleVideoSelect}
              className="hidden"
              aria-label={t('creator.choose_video_file')}
            />
          </div>
        )}

        {/* Text Mode */}
        {mode === 'text' && (
          <div className="flex h-full flex-col">
            {/* Preview */}
            <div
              className={`mx-4 flex min-h-[300px] flex-1 items-center justify-center rounded-2xl px-8 py-12 ${textPreviewGradient.previewClass}`}
            >
              {textContent ? (
                <p className={`max-w-sm text-center text-2xl leading-[1.4] text-white drop-shadow-lg ${textPreviewFont.className}`}>
                  {textContent}
                </p>
              ) : (
                <p className="text-lg text-white drop-shadow">{t('creator.text_placeholder')}</p>
              )}
            </div>

            {/* Controls */}
            <div className="space-y-4 px-4 py-4">
              {/* Templates */}
              {!textContent && (
                <div>
                  <p className="mb-2 text-xs uppercase tracking-wider text-white/80">{t('creator.templates_label')}</p>
                  <div className="flex gap-2 overflow-x-auto pb-1">
                    {STORY_TEMPLATES.map((tpl) => (
                      <Button
                        key={tpl.labelKey}
                        variant="ghost"
                        onPress={() => {
                          setTextContent(t(tpl.textKey));
                          setSelectedGradient(tpl.gradient);
                          setSelectedFont(tpl.font);
                        }}
                        className={`min-h-11 flex-shrink-0 whitespace-nowrap rounded-full px-4 py-2 text-xs transition-colors ${PILL_OFF}`}
                      >
                        {t(tpl.labelKey)}
                      </Button>
                    ))}
                  </div>
                </div>
              )}

              <Textarea
                value={textContent}
                onValueChange={setTextContent}
                placeholder={t('creator.compose_placeholder')}
                aria-label={t('creator.compose_placeholder')}
                variant="secondary"
                maxLength={500}
                minRows={2}
                maxRows={4}
                description={`${textContent.length}/500`}
                classNames={{
                  input: 'text-white placeholder:text-white/75',
                  inputWrapper: 'border-white/40 bg-white/5',
                  description: 'text-white/80 text-right',
                }}
              />

              {/* Gradient picker */}
              {renderGradientPicker(selectedGradient, setSelectedGradient)}

              {/* Font picker */}
              <div>
                <p className="mb-2 text-xs uppercase tracking-wider text-white/80">{t('creator.font_label')}</p>
                <div className="flex gap-2">
                  {FONT_STYLES.map((f, idx) => (
                    <Button
                      key={f.labelKey}
                      variant="ghost"
                      onPress={() => setSelectedFont(idx)}
                      className={`min-h-11 rounded-full px-4 py-2 text-sm transition-all ${f.className} ${
                        selectedFont === idx ? `${PILL_ON} font-medium` : PILL_OFF
                      }`}
                      aria-label={t('creator.font_aria', { font: t(f.labelKey) })}
                      aria-pressed={selectedFont === idx}
                    >
                      {t(f.labelKey)}
                    </Button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Poll Mode */}
        {mode === 'poll' && (
          <div className="flex h-full flex-col">
            {/* Preview */}
            <div
              className={`mx-4 flex min-h-[250px] flex-col items-center justify-center gap-4 rounded-2xl px-8 py-12 ${pollPreviewGradient.previewClass}`}
            >
              {pollQuestion ? (
                <h3 className="text-center text-xl font-bold text-white">{pollQuestion}</h3>
              ) : (
                <p className="text-lg text-white drop-shadow">{t('creator.poll_question_placeholder')}</p>
              )}
              <div className="flex w-full max-w-sm flex-col gap-2">
                {pollOptions.filter((o) => o.trim()).map((option, idx) => (
                  <div
                    key={idx}
                    className="w-full rounded-xl bg-black/30 px-4 py-3 text-sm font-medium text-white"
                  >
                    {option}
                  </div>
                ))}
              </div>
            </div>

            {/* Poll Controls */}
            <div className="space-y-4 px-4 py-4">
              <Input
                fullWidth
value={pollQuestion}
                onValueChange={setPollQuestion}
                placeholder={t('creator.poll_question_placeholder')}
                variant="secondary"
                maxLength={POLL_QUESTION_MAX}
                classNames={{
                  input: 'text-white placeholder:text-white/75',
                  inputWrapper: 'border-white/40 bg-white/5',
                }}
                aria-label={t('creator.aria_poll_question')}
              />

              <div className="space-y-2">
                <p className="text-xs uppercase tracking-wider text-white/80">{t('creator.options_label')}</p>
                {pollOptions.map((option, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <Input
                      fullWidth
value={option}
                      onValueChange={(v) => updatePollOption(idx, v)}
                      placeholder={t('creator.poll_option_placeholder', { number: idx + 1 })}
                      variant="secondary"
                      maxLength={POLL_OPTION_MAX}
                      classNames={{
                        input: 'text-white placeholder:text-white/75',
                        inputWrapper: 'border-white/40 bg-white/5',
                      }}
                      aria-label={t('creator.poll_option_aria', { number: idx + 1 })}
                    />
                    {pollOptions.length > 2 && (
                      <Button
                        isIconOnly
                        variant="ghost"
                        className="size-11 min-h-11 min-w-11 shrink-0 rounded-full bg-white/15 p-0 text-white hover:bg-white/25"
                        onPress={() => removePollOption(idx)}
                        aria-label={t('creator.poll_remove_option_aria', { number: idx + 1 })}
                      >
                        <Minus className="h-4 w-4" aria-hidden="true" />
                      </Button>
                    )}
                  </div>
                ))}
                {pollOptions.length < 4 && (
                  <Button
                    variant="ghost"
                    className={`min-h-11 rounded-full px-4 ${PILL_OFF}`}
                    startContent={<Plus className="h-4 w-4" aria-hidden="true" />}
                    onPress={addPollOption}
                  >
                    {t('creator.poll_add_option_button')}
                  </Button>
                )}
              </div>

              {/* Background picker for poll */}
              {renderGradientPicker(pollGradient, setPollGradient)}
            </div>
          </div>
        )}
      </div>

      {/* Bottom bar */}
      <div className="space-y-3 border-t border-white/15 px-4 py-4">
        {/* Audience selector */}
        <div className="flex flex-wrap items-center justify-center gap-2">
          {([
            { key: 'everyone' as const, icon: Globe, labelKey: 'creator.audience_everyone' },
            { key: 'connections' as const, icon: Users, labelKey: 'creator.audience_connections' },
            { key: 'close_friends' as const, icon: Heart, labelKey: 'creator.audience_close_friends' },
          ]).map(({ key, icon: Icon, labelKey }) => (
            <Button
              key={key}
              variant="ghost"
              onPress={() => chooseAudience(key)}
              className={`flex min-h-11 items-center gap-1.5 rounded-full px-4 py-2 text-xs font-medium transition-all ${
                audience === key ? PILL_ON : PILL_OFF
              }`}
              aria-label={t(labelKey)}
              aria-pressed={audience === key}
            >
              <Icon className="h-3.5 w-3.5" aria-hidden="true" />
              {t(labelKey)}
            </Button>
          ))}
        </div>

        {audience === 'close_friends' && (
          <div className="flex items-center justify-center gap-3 text-sm text-white/90">
            {closeFriendsCount !== null && (
              <span data-testid="close-friends-count">
                {t('creator.close_friends_count', { number: closeFriendsCount })}
              </span>
            )}
            <Button
              variant="ghost"
              className="min-h-11 rounded-full px-4 text-sm font-medium text-white underline underline-offset-4 hover:bg-white/10"
              onPress={() => setCloseFriendsOpen(true)}
            >
              {t('creator.close_friends_edit')}
            </Button>
          </div>
        )}

        <div className="flex items-center justify-between">
          <Button
            variant="ghost"
            className={`min-h-11 rounded-full px-4 ${PILL_OFF}`}
            onPress={handleDiscard}
            startContent={<Trash2 className="h-4 w-4" aria-hidden="true" />}
          >
            {t('creator.discard')}
          </Button>

          <Button
            className="min-h-11 bg-gradient-to-r from-accent-strong to-accent-strong-end font-medium text-white"
            onPress={() => void handleSubmit()}
            isLoading={isSubmitting}
            startContent={!isSubmitting ? <Send className="h-4 w-4" aria-hidden="true" /> : undefined}
          >
            {t('creator.share_story')}
          </Button>
        </div>
      </div>

      {/* Inline confirmations, drawn over the creator itself */}
      {confirmPanel && (
        <div className="absolute inset-0 z-50 flex items-center justify-center bg-black/80 p-6">
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="story-creator-confirm-title"
            aria-describedby="story-creator-confirm-body"
            className="w-full max-w-sm rounded-2xl bg-zinc-900 p-5 text-white shadow-xl ring-1 ring-white/15"
          >
            {confirmPanel === 'discard' ? (
              <>
                <h3 id="story-creator-confirm-title" className="text-lg font-semibold">
                  {t('creator.discard_confirm_title')}
                </h3>
                <p id="story-creator-confirm-body" className="mt-2 text-sm text-white/90">
                  {t('creator.discard_confirm_body')}
                </p>
                <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                  <Button
                    variant="ghost"
                    className={`min-h-11 rounded-full px-4 ${PILL_OFF}`}
                    onPress={() => setConfirmPanel(null)}
                    autoFocus
                  >
                    {t('creator.discard_confirm_keep')}
                  </Button>
                  <Button
                    color="danger"
                    className="min-h-11 rounded-full px-4"
                    onPress={() => {
                      setConfirmPanel(null);
                      closeNow();
                    }}
                  >
                    {t('creator.discard_confirm_yes')}
                  </Button>
                </div>
              </>
            ) : (
              <>
                <h3 id="story-creator-confirm-title" className="text-lg font-semibold">
                  {t('creator.close_friends_empty_title')}
                </h3>
                <p id="story-creator-confirm-body" className="mt-2 text-sm text-white/90">
                  {t('creator.close_friends_empty_warning')}
                </p>
                <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                  <Button
                    variant="ghost"
                    className={`min-h-11 rounded-full px-4 ${PILL_OFF}`}
                    onPress={() => void handleSubmit({ allowEmptyCloseFriends: true })}
                  >
                    {t('creator.close_friends_post_anyway')}
                  </Button>
                  <Button
                    color="primary"
                    className="min-h-11 rounded-full px-4"
                    onPress={() => {
                      setConfirmPanel(null);
                      setCloseFriendsOpen(true);
                    }}
                    autoFocus
                  >
                    {t('creator.close_friends_edit')}
                  </Button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      <CloseFriendsModal
        isOpen={closeFriendsOpen}
        onClose={() => setCloseFriendsOpen(false)}
        onCountChange={setCloseFriendsCount}
      />
        </ModalBody>
      </ModalContent>
    </Modal>
  );
}

export default StoryCreator;
