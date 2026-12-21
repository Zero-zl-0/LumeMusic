package com.lumemusic.player

import android.media.MediaDataSource
import androidx.annotation.Keep
import java.io.IOException
import java.util.concurrent.atomic.AtomicBoolean

// The extractor can ask for very small reads and seek backwards. Cache one
// block locally, while Rust owns network policy, ranges and cancellation.
@Keep
class StreamSource(private val id: String, private val length: Long) : MediaDataSource() {
  private val closed = AtomicBoolean(false)
  @Volatile var failed = false
    private set
  private var start = 0L
  private var block = ByteArray(0)

  private external fun readBlock(id: String, offset: Long): ByteArray?
  private external fun closeStream(id: String)

  override fun getSize(): Long = length

  @Synchronized
  override fun readAt(position: Long, buffer: ByteArray, offset: Int, size: Int): Int {
    if (closed.get() || position < 0 || offset < 0 || size < 0 || offset > buffer.size - size)
      throw IOException("无效的音频读取请求")
    if (size == 0) return 0
    if (position >= length) return -1
    if (position < start || position - start >= block.size) {
      val bytes = try {
        readBlock(id, position)
      } catch (error: UnsatisfiedLinkError) {
        failed = true
        throw IOException("分段播放不可用", error)
      }
      if (closed.get()) throw IOException("音频已关闭")
      if (bytes == null || bytes.isEmpty()) {
        failed = true
        throw IOException("音频分段读取失败")
      }
      failed = false
      block = bytes
      start = position
    }
    val index = (position - start).toInt()
    val count = minOf(size, block.size - index)
    block.copyInto(buffer, offset, index, index + count)
    return count
  }

  override fun close() {
    if (closed.compareAndSet(false, true)) {
      try {
        closeStream(id)
      } catch (_: UnsatisfiedLinkError) {
        // Rust also releases the session when native preparation fails.
      }
    }
  }
}
