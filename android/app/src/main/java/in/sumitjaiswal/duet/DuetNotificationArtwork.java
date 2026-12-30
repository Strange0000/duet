package in.sumitjaiswal.duet;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.BitmapShader;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.LinearGradient;
import android.graphics.Matrix;
import android.graphics.Paint;
import android.graphics.RectF;
import android.graphics.Shader;
import android.graphics.Typeface;
import android.graphics.drawable.Drawable;
import androidx.core.content.ContextCompat;
import androidx.core.graphics.drawable.DrawableCompat;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/**
 * Renders crisp, cohesive Duet notification artwork for the Android shade:
 * - Real Duet squircle logo tile (matches public/duet-icon.svg)
 * - Circular profile photos with optional bottom-right type badge
 * - Zero-latency circular initial-letter fallback with type badge
 * - Rounded-square album artwork for media playback notifications
 * - Safe bounded HTTP bitmap decoding (prevents OOM on large images)
 */
final class DuetNotificationArtwork {
    static final int AVATAR_SIZE_PX = 160;
    static final int MEDIA_SIZE_PX = 256;

    private DuetNotificationArtwork() {}

    /** Render Duet's squircle equalizer logo tile (used for events, system & media fallback). */
    static Bitmap duetLogoTile(int sizePx) {
        int s = Math.max(48, sizePx);
        Bitmap out = Bitmap.createBitmap(s, s, Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(out);
        Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        float rx = s * (16f / 64f);
        RectF tile = new RectF(0, 0, s, s);
        paint.setShader(new LinearGradient(
                0, 0, s, s,
                new int[]{0xFF3A2548, 0xFF79508F, 0xFF533166},
                new float[]{0f, 0.52f, 1f},
                Shader.TileMode.CLAMP));
        canvas.drawRoundRect(tile, rx, rx, paint);

        paint.setShader(new LinearGradient(
                0, 0, 0, s,
                0x47FFFFFF, 0x00FFFFFF, Shader.TileMode.CLAMP));
        canvas.drawRoundRect(tile, rx, rx, paint);

        paint.setShader(null);
        paint.setStyle(Paint.Style.STROKE);
        paint.setStrokeWidth(Math.max(1f, s * (1.5f / 64f)));
        paint.setColor(0x52F0D9F5);
        float inset = paint.getStrokeWidth() / 2f;
        canvas.drawRoundRect(new RectF(inset, inset, s - inset, s - inset), rx, rx, paint);

        // Four synchronized equalizer bars (mirrors public/duet-icon.svg)
        paint.setStyle(Paint.Style.FILL);
        float k = s / 64f;
        float barR = 3.25f * k;
        paint.setColor(0xFFF5EBFA);
        canvas.drawRoundRect(new RectF(14f * k, 21f * k, 20.5f * k, 43f * k), barR, barR, paint);
        paint.setColor(0xFFFFFAFF);
        canvas.drawRoundRect(new RectF(24f * k, 13.5f * k, 30.5f * k, 50.5f * k), barR, barR, paint);
        paint.setColor(0xFFE6C7EA);
        canvas.drawRoundRect(new RectF(34f * k, 24f * k, 40.5f * k, 49f * k), barR, barR, paint);
        paint.setColor(0xFFF5EBFA);
        canvas.drawRoundRect(new RectF(44f * k, 17f * k, 50.5f * k, 47f * k), barR, barR, paint);

        // Sync pulse dots
        paint.setColor(0xD9E6C7EA);
        canvas.drawCircle(17.25f * k, 14.5f * k, 2.25f * k, paint);
        paint.setColor(0xD9FFFAFF);
        canvas.drawCircle(47.25f * k, 52f * k, 2.25f * k, paint);
        return out;
    }

    /** Crisp rounded-square media artwork tile (safe fallback to Duet logo tile). */
    static Bitmap roundedArtworkTile(Bitmap raw, int sizePx) {
        if (raw == null) return duetLogoTile(sizePx);
        int s = Math.max(64, sizePx);
        Bitmap out = Bitmap.createBitmap(s, s, Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(out);
        Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.FILTER_BITMAP_FLAG);
        BitmapShader shader = new BitmapShader(raw, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP);
        shader.setLocalMatrix(centerCropMatrix(raw.getWidth(), raw.getHeight(), s, s));
        paint.setShader(shader);
        float radius = s * 0.16f;
        canvas.drawRoundRect(new RectF(0, 0, s, s), radius, radius, paint);
        return out;
    }

    /** Instant circular fallback avatar with initial(s) + optional type badge. */
    static Bitmap circleInitialAvatar(Context context, String label, int accentColor, int badgeIconRes, int sizePx) {
        int s = Math.max(64, sizePx);
        Bitmap out = Bitmap.createBitmap(s, s, Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(out);
        Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        float radius = s * 0.5f;

        int darkTone = blendColor(accentColor, Color.BLACK, 0.28f);
        paint.setShader(new LinearGradient(0, 0, s, s, accentColor, darkTone, Shader.TileMode.CLAMP));
        canvas.drawCircle(radius, radius, radius, paint);

        paint.setShader(null);
        paint.setColor(Color.WHITE);
        paint.setTextAlign(Paint.Align.CENTER);
        paint.setTypeface(Typeface.create(Typeface.DEFAULT, Typeface.BOLD));
        paint.setTextSize(s * 0.40f);
        String initial = extractInitial(label);
        Paint.FontMetrics fm = paint.getFontMetrics();
        float textY = radius - (fm.ascent + fm.descent) * 0.5f;
        canvas.drawText(initial, radius, textY, paint);

        if (badgeIconRes != 0) {
            drawBadge(context, canvas, s, accentColor, badgeIconRes);
        }
        return out;
    }

    /** Circular crop of a downloaded profile photo + optional type badge. */
    static Bitmap circlePhotoAvatar(Context context, Bitmap raw, int accentColor, int badgeIconRes, int sizePx) {
        if (raw == null) return circleInitialAvatar(context, "D", accentColor, badgeIconRes, sizePx);
        int s = Math.max(64, sizePx);
        Bitmap out = Bitmap.createBitmap(s, s, Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(out);
        Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.FILTER_BITMAP_FLAG);
        BitmapShader shader = new BitmapShader(raw, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP);
        shader.setLocalMatrix(centerCropMatrix(raw.getWidth(), raw.getHeight(), s, s));
        paint.setShader(shader);
        float radius = s * 0.5f;
        canvas.drawCircle(radius, radius, radius, paint);

        if (badgeIconRes != 0) {
            drawBadge(context, canvas, s, accentColor, badgeIconRes);
        }
        return out;
    }

    /** Draw a circular icon badge at bottom-right with a crisp ring separator. */
    private static void drawBadge(Context context, Canvas canvas, int sizePx, int accentColor, int iconRes) {
        float badgeR = sizePx * 0.19f;
        float ring = Math.max(2f, sizePx * 0.032f);
        float cx = sizePx - badgeR - ring * 0.4f;
        float cy = sizePx - badgeR - ring * 0.4f;

        Paint p = new Paint(Paint.ANTI_ALIAS_FLAG);
        p.setColor(0xFF18141C);
        canvas.drawCircle(cx, cy, badgeR + ring, p);

        p.setColor(accentColor);
        canvas.drawCircle(cx, cy, badgeR, p);

        Drawable icon = ContextCompat.getDrawable(context, iconRes);
        if (icon != null) {
            icon = DrawableCompat.wrap(icon.mutate());
            DrawableCompat.setTint(icon, Color.WHITE);
            int half = Math.round(badgeR * 0.62f);
            icon.setBounds(Math.round(cx - half), Math.round(cy - half),
                    Math.round(cx + half), Math.round(cy + half));
            icon.draw(canvas);
        }
    }

    /** Safe bounded download of an HTTP(S) image into a small bitmap. */
    static Bitmap fetchBitmap(String url, int maxDimPx) {
        if (url == null || (!url.startsWith("https://") && !url.startsWith("http://"))) return null;
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) new URL(url).openConnection();
            conn.setConnectTimeout(4000);
            conn.setReadTimeout(4000);
            conn.setInstanceFollowRedirects(true);
            int code = conn.getResponseCode();
            if (code < 200 || code >= 300) return null;
            byte[] data = readBounded(conn.getInputStream(), 2 * 1024 * 1024);
            if (data == null || data.length == 0) return null;

            BitmapFactory.Options bounds = new BitmapFactory.Options();
            bounds.inJustDecodeBounds = true;
            BitmapFactory.decodeByteArray(data, 0, data.length, bounds);
            if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null;

            BitmapFactory.Options opts = new BitmapFactory.Options();
            opts.inSampleSize = computeSampleSize(bounds.outWidth, bounds.outHeight, maxDimPx);
            return BitmapFactory.decodeByteArray(data, 0, data.length, opts);
        } catch (Exception ignored) {
            return null;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private static byte[] readBounded(InputStream in, int maxBytes) {
        try (InputStream stream = in; ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buf = new byte[8192];
            int total = 0;
            int n;
            while ((n = stream.read(buf)) != -1) {
                total += n;
                if (total > maxBytes) return null;
                out.write(buf, 0, n);
            }
            return out.toByteArray();
        } catch (Exception ignored) {
            return null;
        }
    }

    private static int computeSampleSize(int w, int h, int maxDim) {
        int sample = 1;
        while ((w / sample) > maxDim * 2 || (h / sample) > maxDim * 2) {
            sample *= 2;
        }
        return sample;
    }

    private static Matrix centerCropMatrix(int srcW, int srcH, int dstW, int dstH) {
        Matrix matrix = new Matrix();
        float scale = Math.max((float) dstW / srcW, (float) dstH / srcH);
        float dx = (dstW - srcW * scale) * 0.5f;
        float dy = (dstH - srcH * scale) * 0.5f;
        matrix.setScale(scale, scale);
        matrix.postTranslate(dx, dy);
        return matrix;
    }

    private static int blendColor(int from, int to, float ratio) {
        float inv = 1f - ratio;
        int r = Math.round(Color.red(from) * inv + Color.red(to) * ratio);
        int g = Math.round(Color.green(from) * inv + Color.green(to) * ratio);
        int b = Math.round(Color.blue(from) * inv + Color.blue(to) * ratio);
        return Color.rgb(r, g, b);
    }

    private static String extractInitial(String raw) {
        if (raw == null) return "D";
        String trimmed = raw.trim().replaceFirst("^@", "");
        if (trimmed.isEmpty()) return "D";
        int cp = trimmed.codePointAt(0);
        return new String(Character.toChars(cp)).toUpperCase();
    }
}
