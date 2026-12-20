/*
 * webcamo-v4l2 — keeps the v4l2loopback device usable between producers.
 *
 *   webcamo-v4l2 reset   <dev>
 *   webcamo-v4l2 prepare <dev> <width> <height> <fps>   prints "WIDTHxHEIGHT"
 *
 * Why: v4l2loopback 0.12.7 (Ubuntu 24.04) clears "ready for output" when ffmpeg
 * write()s a frame and only sets it again when an opener marked as WRITER
 * closes. ffmpeg is never marked, so once any program has queried the camera,
 * the next ffmpeg fails with "VIDIOC_G_FMT: Invalid argument" until the module
 * is reloaded. STREAMON on the output side marks us as WRITER; closing then
 * releases the device. No root needed.
 */
#include <errno.h>
#include <fcntl.h>
#include <linux/videodev2.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/ioctl.h>
#include <unistd.h>

static int open_dev(const char *dev) {
  int fd = open(dev, O_RDWR);
  if (fd < 0) fprintf(stderr, "webcamo-v4l2: %s: %s\n", dev, strerror(errno));
  return fd;
}

static int reset(const char *dev) {
  int type = V4L2_BUF_TYPE_VIDEO_OUTPUT;
  struct v4l2_capability cap;
  int fd = open_dev(dev);
  if (fd < 0) return 1;
  /* EINVAL is expected without buffers; the WRITER mark is already set. */
  (void)ioctl(fd, VIDIOC_STREAMON, &type);
  close(fd);

  /* The kernel checks a cached copy of the capabilities; QUERYCAP refreshes it. */
  fd = open_dev(dev);
  if (fd < 0) return 1;
  int rc = ioctl(fd, VIDIOC_QUERYCAP, &cap);
  close(fd);
  return rc < 0;
}

static int prepare(const char *dev, int width, int height, int fps) {
  if (reset(dev)) return 1;
  int fd = open_dev(dev);
  if (fd < 0) return 1;

  struct v4l2_format fmt;
  memset(&fmt, 0, sizeof fmt);
  fmt.type = V4L2_BUF_TYPE_VIDEO_OUTPUT;
  fmt.fmt.pix.width = (unsigned)width;
  fmt.fmt.pix.height = (unsigned)height;
  fmt.fmt.pix.pixelformat = V4L2_PIX_FMT_YUV420;
  fmt.fmt.pix.field = V4L2_FIELD_NONE;
  /* While a call holds the camera the driver answers with the current format. */
  if (ioctl(fd, VIDIOC_S_FMT, &fmt) < 0) {
    fprintf(stderr, "webcamo-v4l2: S_FMT: %s\n", strerror(errno));
    close(fd);
    return 1;
  }

  struct v4l2_streamparm parm;
  memset(&parm, 0, sizeof parm);
  parm.type = V4L2_BUF_TYPE_VIDEO_OUTPUT;
  parm.parm.output.timeperframe.numerator = 1;
  parm.parm.output.timeperframe.denominator = (unsigned)fps;
  /* Not fatal: calls would only see the old advertised frame rate. */
  if (ioctl(fd, VIDIOC_S_PARM, &parm) < 0)
    fprintf(stderr, "webcamo-v4l2: S_PARM: %s\n", strerror(errno));

  printf("%ux%u\n", fmt.fmt.pix.width, fmt.fmt.pix.height);
  close(fd);
  return 0;
}

int main(int argc, char **argv) {
  if (argc == 3 && strcmp(argv[1], "reset") == 0) return reset(argv[2]);
  if (argc == 6 && strcmp(argv[1], "prepare") == 0) {
    int w = atoi(argv[3]), h = atoi(argv[4]), fps = atoi(argv[5]);
    if (w > 0 && h > 0 && fps > 0) return prepare(argv[2], w, h, fps);
  }
  fprintf(stderr, "usage: webcamo-v4l2 reset <dev> | prepare <dev> <w> <h> <fps>\n");
  return 2;
}
