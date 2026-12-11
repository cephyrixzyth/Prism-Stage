/* A stand-in NDI runtime for tests/ndi-input-smoke.cjs: one source, "FAKE (Bars)",
   whose frames are yellow, green, red and black quarters (blue counts up).
   Build: gcc -shared -fPIC -o /tmp/libfakendi.so tests/fixtures/fake-ndi.c
   Run:   PRISM_NDI_LIBRARY=/tmp/libfakendi.so python3 launch.py --no-browser */
#include <stdint.h>
#include <stdbool.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
typedef struct { const char* name; const char* url; } src_t;
typedef struct { int xres,yres,fourcc,frn,frd; float ar; int fft; int64_t tc; uint8_t* p; int stride; const char* meta; int64_t ts; } vf_t;
static src_t srcs[1] = {{"FAKE (Bars)", 0}};
static int n = 0;
bool NDIlib_initialize(void){return true;}
void* NDIlib_find_create_v2(void* c){return (void*)1;}
void NDIlib_find_destroy(void* f){}
const src_t* NDIlib_find_get_current_sources(void* f, uint32_t* c){*c=1;return srcs;}
void* NDIlib_recv_create_v3(void* c){return (void*)2;}
void NDIlib_recv_destroy(void* r){}
int NDIlib_recv_capture_v2(void* r, vf_t* v, void* a, void* m, uint32_t t){
  usleep(33000); n++;
  int w=320,h=180,s=w*4+64; uint8_t* p=calloc(s*h,1);
  for(int y=0;y<h;y++)for(int x=0;x<w;x++){uint8_t* q=p+y*s+x*4; q[0]=x<w/2?255:0; q[1]=y<h/2?255:0; q[2]=(n*4)&255; q[3]=255;}
  memset(v,0,sizeof *v); v->xres=w; v->yres=h; v->p=p; v->stride=s; return 1;}
void NDIlib_recv_free_video_v2(void* r, vf_t* v){free(v->p);}
/* send side stubs so video_out loader is happy too */
void* NDIlib_send_create(void* c){return 0;} void NDIlib_send_destroy(void* s){}
void NDIlib_send_send_video_v2(void* s, void* v){} int NDIlib_send_get_no_connections(void* s, uint32_t t){return 0;}
