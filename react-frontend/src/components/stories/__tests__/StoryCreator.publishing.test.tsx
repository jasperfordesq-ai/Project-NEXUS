// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * StoryCreator regression tests: edits are posted, work is not lost,
 * video limits, close friends audience, translated labels.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act, within } from '@/test/test-utils';
import { api } from '@/lib/api';

vi.mock('@/lib/api', () => ({
  api: {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
    upload: vi.fn(),
  },
}));

const mockToast = {
  success: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
};

vi.mock('@/contexts', () => ({
  useToast: vi.fn(() => mockToast),
  useTheme: () => ({ resolvedTheme: 'light', toggleTheme: vi.fn(), theme: 'system', setTheme: vi.fn() }),
  useNotifications: () => ({ unreadCount: 0, counts: {}, notifications: [], markAsRead: vi.fn(), markAllAsRead: vi.fn(), hasMore: false, loadMore: vi.fn(), isLoading: false, refresh: vi.fn() }),
  usePusher: () => ({ channel: null, isConnected: false }),
  usePusherOptional: () => null,
  useCookieConsent: () => ({ consent: null, showBanner: false, openPreferences: vi.fn(), resetConsent: vi.fn(), saveConsent: vi.fn(), hasConsent: vi.fn(() => true), updateConsent: vi.fn() }),
  readStoredConsent: () => null,
  useMenuContext: () => ({ headerMenus: [], mobileMenus: [], hasCustomMenus: false }),
  useFeature: vi.fn(() => true),
  useModule: vi.fn(() => true),
  useAuth: () => ({ user: { id: 1, name: 'Test User' }, isAuthenticated: true, login: vi.fn(), logout: vi.fn(), register: vi.fn(), updateUser: vi.fn(), refreshUser: vi.fn(), status: 'idle', error: null }),
  useTenant: () => ({ tenant: { id: 2, name: 'Test', slug: 'test', tagline: null }, branding: { name: 'Test', logo_url: null }, tenantSlug: 'test', tenantPath: (p: string) => '/test' + p, isLoading: false, hasFeature: vi.fn(() => true), hasModule: vi.fn(() => true) }),
}));

vi.mock('@/lib/logger', () => ({
  logError: vi.fn(),
}));

vi.mock('@/lib/compress-image', () => ({
  compressImage: vi.fn(async (file: File) => file),
}));

vi.mock('@/lib/motion', async () => {
  const actual = await vi.importActual<typeof import('@/lib/motion')>('@/lib/motion');
  return {
    ...actual,
    motion: {
      ...actual.motion,
      div: ({ children, ...props }: React.PropsWithChildren<Record<string, unknown>>) => {
        const htmlProps: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(props)) {
          if (!['initial', 'animate', 'exit', 'transition', 'variants', 'whileHover', 'whileTap', 'layout'].includes(k)) {
            htmlProps[k] = v;
          }
        }
        return <div {...htmlProps}>{children}</div>;
      },
    },
    AnimatePresence: ({ children }: React.PropsWithChildren) => <>{children}</>,
  };
});

import {
  StoryCreator,
  GRADIENT_PRESETS,
  STORY_TEMPLATES,
  MAX_VIDEO_BYTES,
  drawCanvasSize,
} from '../StoryCreator';
import { resolveStoryGradient } from '../storyBackground';

// ─────────────────────────────────────────────────────────────────────────────
// Browser media stand-ins (jsdom has no canvas, image decoding or recorder)
// ─────────────────────────────────────────────────────────────────────────────

interface FakeCtx {
  filter: string;
  lineCap: string;
  lineJoin: string;
  strokeStyle: string;
  lineWidth: number;
  drawImage: ReturnType<typeof vi.fn>;
  beginPath: ReturnType<typeof vi.fn>;
  moveTo: ReturnType<typeof vi.fn>;
  lineTo: ReturnType<typeof vi.fn>;
  stroke: ReturnType<typeof vi.fn>;
  clearRect: ReturnType<typeof vi.fn>;
  translate: ReturnType<typeof vi.fn>;
  scale: ReturnType<typeof vi.fn>;
  filtersUsed: string[];
}

let contexts: FakeCtx[] = [];

function makeCtx(): FakeCtx {
  const ctx = {
    _filter: 'none',
    filtersUsed: [] as string[],
    lineCap: 'butt',
    lineJoin: 'miter',
    strokeStyle: '#000',
    lineWidth: 1,
    drawImage: vi.fn(),
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    stroke: vi.fn(),
    clearRect: vi.fn(),
    translate: vi.fn(),
    scale: vi.fn(),
    get filter() {
      return this._filter;
    },
    set filter(v: string) {
      this._filter = v;
      this.filtersUsed.push(v);
    },
  };
  return ctx as unknown as FakeCtx;
}

class FakeImage {
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  naturalWidth = 1200;
  naturalHeight = 1600;
  width = 1200;
  height = 1600;
  set src(_v: string) {
    setTimeout(() => this.onload?.(), 0);
  }
}

class FakeRecorder {
  static isTypeSupported = vi.fn(() => true);
  static last: FakeRecorder | null = null;
  state: 'inactive' | 'recording' = 'inactive';
  mimeType = 'video/webm';
  ondataavailable: ((e: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  start = vi.fn(() => {
    this.state = 'recording';
  });
  stop = vi.fn(() => {
    this.state = 'inactive';
    this.onstop?.();
  });
  constructor() {
    FakeRecorder.last = this;
  }
}

function fakeStream() {
  const track = { stop: vi.fn() };
  return { track, stream: { getTracks: () => [track] } as unknown as MediaStream };
}

const createdVideos: HTMLVideoElement[] = [];
const realCreateElement = document.createElement.bind(document);

beforeEach(() => {
  vi.clearAllMocks();
  contexts = [];
  createdVideos.length = 0;
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function () {
    const ctx = makeCtx();
    contexts.push(ctx);
    return ctx as unknown as CanvasRenderingContext2D;
  } as unknown as typeof HTMLCanvasElement.prototype.getContext);
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (cb: BlobCallback) {
    cb(new Blob(['rendered'], { type: 'image/jpeg' }));
  });
  vi.spyOn(document, 'createElement').mockImplementation(((tag: string, opts?: ElementCreationOptions) => {
    const el = realCreateElement(tag, opts);
    if (tag === 'video') createdVideos.push(el as HTMLVideoElement);
    return el;
  }) as typeof document.createElement);
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  vi.stubGlobal('Image', FakeImage);
  vi.stubGlobal('MediaRecorder', FakeRecorder);
  URL.createObjectURL = vi.fn(() => `blob:video-${createdVideos.length}`);
  URL.revokeObjectURL = vi.fn();
  vi.mocked(api.get).mockResolvedValue({ success: true, data: [] });
  vi.mocked(api.post).mockResolvedValue({ success: true });
  vi.mocked(api.upload).mockResolvedValue({ success: true });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const props = () => ({ onClose: vi.fn(), onCreated: vi.fn() });

function shareButton() {
  return screen.getByText('Share Story');
}

async function choosePhoto() {
  fireEvent.click(screen.getByRole('button', { name: /photo mode/i }));
  const input = document.querySelector('input[type="file"][accept="image/*"]') as HTMLInputElement;
  fireEvent.change(input, { target: { files: [new File(['x'], 'IMG_1.jpg', { type: 'image/jpeg' })] } });
  await screen.findByAltText('Story preview');
}

async function chooseVideo(duration: number) {
  fireEvent.click(screen.getByRole('button', { name: /video mode/i }));
  const input = document.querySelector('input[type="file"][accept^="video/"]') as HTMLInputElement;
  fireEvent.change(input, { target: { files: [new File(['v'], 'clip.mp4', { type: 'video/mp4' })] } });
  // First created <video> is the duration probe, the second grabs the poster frame.
  const [probe, poster] = createdVideos;
  Object.defineProperty(probe, 'duration', { configurable: true, value: duration });
  act(() => {
    probe!.onloadedmetadata?.(new Event('loadedmetadata'));
  });
  return poster!;
}

// ─────────────────────────────────────────────────────────────────────────────

describe('StoryCreator — what you see is what gets posted', () => {
  it('bakes the chosen filter into the uploaded photo', async () => {
    const p = props();
    render(<StoryCreator {...p} />);
    await choosePhoto();

    fireEvent.click(screen.getByRole('button', { name: 'B&W filter' }));
    fireEvent.click(shareButton());

    await waitFor(() => expect(api.upload).toHaveBeenCalled());
    const form = vi.mocked(api.upload).mock.calls[0]![1] as FormData;
    const media = form.get('media') as File;
    expect(media.name).not.toBe('IMG_1.jpg');
    expect(media.type).toBe('image/jpeg');
    // The export canvas used the same CSS filter as the preview.
    expect(contexts.some((c) => c.filtersUsed.includes('grayscale(1)'))).toBe(true);
    const exportCtx = contexts.find((c) => c.filtersUsed.includes('grayscale(1)'))!;
    expect(exportCtx.drawImage).toHaveBeenCalledWith(expect.any(FakeImage), 0, 0, 1200, 1600);
  });

  it('pastes the drawing on top of the photo', async () => {
    const p = props();
    render(<StoryCreator {...p} />);
    await choosePhoto();

    fireEvent.click(screen.getByRole('button', { name: 'Toggle drawing mode' }));
    const canvas = screen.getByTestId('story-draw-canvas');
    fireEvent.pointerDown(canvas, { clientX: 10, clientY: 10 });
    fireEvent.pointerMove(canvas, { clientX: 20, clientY: 30 });
    fireEvent.pointerUp(canvas);
    fireEvent.click(shareButton());

    await waitFor(() => expect(api.upload).toHaveBeenCalled());
    const form = vi.mocked(api.upload).mock.calls[0]![1] as FormData;
    expect((form.get('media') as File).name).not.toBe('IMG_1.jpg');
    // Last context is the export canvas: photo first, then the drawing canvas.
    const exportCtx = contexts[contexts.length - 1]!;
    expect(exportCtx.drawImage).toHaveBeenCalledTimes(2);
    expect(exportCtx.drawImage.mock.calls[1]![0]).toBe(canvas);
  });

  it('uploads a plain photo unchanged', async () => {
    const p = props();
    render(<StoryCreator {...p} />);
    await choosePhoto();
    fireEvent.click(shareButton());

    await waitFor(() => expect(api.upload).toHaveBeenCalled());
    const form = vi.mocked(api.upload).mock.calls[0]![1] as FormData;
    expect((form.get('media') as File).name).toBe('IMG_1.jpg');
  });

  it('discarding a photo also resets the filter', async () => {
    const p = props();
    render(<StoryCreator {...p} />);
    await choosePhoto();
    fireEvent.click(screen.getByRole('button', { name: 'B&W filter' }));
    fireEvent.click(screen.getByText('Discard'));
    await choosePhoto();
    expect(screen.getByRole('button', { name: 'None filter' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('gives the drawing canvas the photo\'s own shape, so lines land where drawn', () => {
    expect(drawCanvasSize(1600, 900)).toEqual({ width: 1440, height: 810 });
    expect(drawCanvasSize(900, 2000)).toEqual({ width: 648, height: 1440 });
    expect(drawCanvasSize(800, 600)).toEqual({ width: 800, height: 600 });
  });
});

describe('StoryCreator — not losing work', () => {
  it('asks before closing when there is something to lose', () => {
    const p = props();
    render(<StoryCreator {...p} />);
    fireEvent.change(screen.getByPlaceholderText("What's on your mind?"), { target: { value: 'Draft' } });

    fireEvent.click(screen.getByRole('button', { name: 'Close creator' }));
    expect(p.onClose).not.toHaveBeenCalled();
    const panel = screen.getByRole('alertdialog', { name: 'Discard this story?' });

    fireEvent.click(within(panel).getByText('Keep editing'));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Close creator' }));
    fireEvent.click(within(screen.getByRole('alertdialog')).getByText('Discard'));
    expect(p.onClose).toHaveBeenCalledTimes(1);
  });

  it('Escape asks first, and a second Escape cancels the question', () => {
    const p = props();
    render(<StoryCreator {...p} />);
    fireEvent.change(screen.getByPlaceholderText("What's on your mind?"), { target: { value: 'Draft' } });

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(p.onClose).not.toHaveBeenCalled();
  });

  it('Escape while typing in a field does not close', () => {
    const p = props();
    render(<StoryCreator {...p} />);
    const field = screen.getByPlaceholderText("What's on your mind?");
    field.focus();
    fireEvent.keyDown(field, { key: 'Escape' });
    expect(p.onClose).not.toHaveBeenCalled();
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });

  it('closes straight away when nothing has been added', () => {
    const p = props();
    render(<StoryCreator {...p} />);
    fireEvent.click(screen.getByRole('button', { name: 'Close creator' }));
    expect(p.onClose).toHaveBeenCalledTimes(1);
  });
});

describe('StoryCreator — video', () => {
  it('warns above 30 seconds, and the warning says 30', async () => {
    render(<StoryCreator {...props()} />);
    await chooseVideo(45);
    expect(await screen.findByText('Only the first 30 seconds of this video will be shown in your story.')).toBeInTheDocument();
  });

  it('does not warn for a short video', async () => {
    render(<StoryCreator {...props()} />);
    await chooseVideo(20);
    await screen.findByText('20s');
    expect(screen.queryByText(/Only the first 30 seconds/)).not.toBeInTheDocument();
  });

  it('sends a poster frame as the thumbnail', async () => {
    render(<StoryCreator {...props()} />);
    const poster = await chooseVideo(12);
    Object.defineProperty(poster, 'videoWidth', { configurable: true, value: 720 });
    Object.defineProperty(poster, 'videoHeight', { configurable: true, value: 1280 });
    Object.defineProperty(poster, 'duration', { configurable: true, value: 12 });
    poster.onloadeddata?.(new Event('loadeddata'));
    expect(poster.currentTime).toBe(0.5);
    await act(async () => {
      poster.onseeked?.(new Event('seeked'));
    });

    fireEvent.click(shareButton());
    await waitFor(() => expect(api.upload).toHaveBeenCalled());
    const form = vi.mocked(api.upload).mock.calls[0]![1] as FormData;
    expect(form.get('thumbnail')).toBeInstanceOf(File);
    expect(form.get('duration')).toBe('12');
  });

  it('turns the camera off when switching from Photo to Video, then asks for sound', async () => {
    const first = fakeStream();
    const second = fakeStream();
    const getUserMedia = vi.fn()
      .mockResolvedValueOnce(first.stream)
      .mockResolvedValueOnce(second.stream);
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } });

    render(<StoryCreator {...props()} />);
    fireEvent.click(screen.getByRole('button', { name: /photo mode/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Open camera' }));
    await screen.findByRole('button', { name: 'Capture' });
    expect(getUserMedia.mock.calls[0]![0]).toMatchObject({ audio: false });

    fireEvent.click(screen.getByRole('button', { name: /video mode/i }));
    expect(first.track.stop).toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Record video' }));
    await screen.findByRole('button', { name: 'Start recording' });
    expect(getUserMedia.mock.calls[1]![0]).toMatchObject({ audio: true });
  });

  it('counts down and stops recording at 30 seconds', async () => {
    const { stream } = fakeStream();
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: vi.fn().mockResolvedValue(stream) },
    });

    render(<StoryCreator {...props()} />);
    fireEvent.click(screen.getByRole('button', { name: /video mode/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Record video' }));
    const startBtn = await screen.findByRole('button', { name: 'Start recording' });

    vi.useFakeTimers();
    fireEvent.click(startBtn);
    expect(screen.getByTestId('recording-countdown')).toHaveTextContent('30s left');

    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    expect(screen.getByTestId('recording-countdown')).toHaveTextContent('20s left');

    act(() => {
      vi.advanceTimersByTime(20_500);
    });
    expect(FakeRecorder.last!.stop).toHaveBeenCalled();
    expect(mockToast.info).toHaveBeenCalledWith('Recording stopped at the 30-second limit.');
  });

  it('stops recording before the file passes 50 MB', async () => {
    const { stream } = fakeStream();
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: vi.fn().mockResolvedValue(stream) },
    });

    render(<StoryCreator {...props()} />);
    fireEvent.click(screen.getByRole('button', { name: /video mode/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Record video' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Start recording' }));

    const recorder = FakeRecorder.last!;
    act(() => {
      recorder.ondataavailable?.({ data: { size: MAX_VIDEO_BYTES } as Blob });
    });
    expect(recorder.stop).toHaveBeenCalled();
    expect(mockToast.info).toHaveBeenCalledWith('Recording stopped because the video reached the 50 MB limit.');
  });
});

describe('StoryCreator — close friends audience', () => {
  it('shows the list size, and warns before posting to an empty list', async () => {
    const p = props();
    render(<StoryCreator {...p} />);
    fireEvent.change(screen.getByPlaceholderText("What's on your mind?"), { target: { value: 'Hello' } });

    fireEvent.click(screen.getByRole('button', { name: 'Close friends' }));
    expect(await screen.findByText('People on your list: 0')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Edit list' })).toBeInTheDocument();

    fireEvent.click(shareButton());
    const panel = await screen.findByRole('alertdialog', { name: 'Your close friends list is empty' });
    expect(api.post).not.toHaveBeenCalled();

    fireEvent.click(within(panel).getByText('Share anyway'));
    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith('/v2/stories', expect.objectContaining({ audience: 'close_friends' })),
    );
  });

  it('posts without asking when the list has people on it', async () => {
    vi.mocked(api.get).mockResolvedValue({ success: true, data: [{ friend_id: 5, first_name: 'Ann', name: 'Ann' }] });
    render(<StoryCreator {...props()} />);
    fireEvent.change(screen.getByPlaceholderText("What's on your mind?"), { target: { value: 'Hello' } });
    fireEvent.click(screen.getByRole('button', { name: 'Close friends' }));
    await screen.findByText('People on your list: 1');
    fireEvent.click(shareButton());
    await waitFor(() => expect(api.post).toHaveBeenCalled());
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });
});

describe('StoryCreator — wording and limits', () => {
  it('inserts template text in the member’s language', () => {
    render(<StoryCreator {...props()} />);
    fireEvent.click(screen.getByText('Ask Me Anything'));
    expect(screen.getByPlaceholderText("What's on your mind?")).toHaveValue('Ask me anything!');
  });

  it('labels every control through translations', () => {
    render(<StoryCreator {...props()} />);
    fireEvent.click(screen.getByRole('button', { name: /poll mode/i }));
    expect(screen.getByPlaceholderText('Option 1')).toHaveAttribute('maxlength', '80');
    expect(screen.getByLabelText('Poll option 2')).toBeInTheDocument();
    expect(screen.getByLabelText('Poll question')).toHaveAttribute('maxlength', '200');
    fireEvent.click(screen.getByText('Add Option'));
    expect(screen.getByRole('button', { name: 'Remove option 3' })).toBeInTheDocument();
  });

  it('only offers background names the server accepts', () => {
    for (const preset of GRADIENT_PRESETS) {
      // A known name resolves to a real colour gradient; an unknown one falls through.
      expect(resolveStoryGradient(preset.class)).toMatch(/^linear-gradient\(135deg, #/);
    }
    for (const tpl of STORY_TEMPLATES) {
      expect(GRADIENT_PRESETS[tpl.gradient]).toBeDefined();
    }
  });
});
