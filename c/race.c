#include <pthread.h>
#include <semaphore.h>
#include <stdio.h>
#include <string.h>
#include <unistd.h>
#define NG 3
#define TRIALS 10000

static int owner[NG];                 /* -1 = libre, sinon numéro du vol */
static pthread_mutex_t mtx = PTHREAD_MUTEX_INITIALIZER;
static pthread_mutex_t start_mtx = PTHREAD_MUTEX_INITIALIZER;
static pthread_cond_t start_cond = PTHREAD_COND_INITIALIZER;
static sem_t free_gates;
static int use_sync, got[2], start_ready;

static int reserve(int flight){
  int g=-1;
  if(use_sync){ sem_wait(&free_gates); pthread_mutex_lock(&mtx); }
  for(int i=0;i<NG;i++) if(owner[i]==-1){ g=i; break; }   /* lecture */
  usleep(50);                                             /* fenêtre de course */
  if(g>=0) owner[g]=flight;                               /* écriture */
  if(use_sync) pthread_mutex_unlock(&mtx);
  return g;
}
static void *worker(void *a){
  int id=(int)(long)a;
  pthread_mutex_lock(&start_mtx);
  if(++start_ready == 2) pthread_cond_broadcast(&start_cond);
  else while(start_ready < 2) pthread_cond_wait(&start_cond,&start_mtx);
  pthread_mutex_unlock(&start_mtx);
  got[id]=reserve(id+1);
  return NULL;
}
int main(int argc,char **argv){
  use_sync = argc>1 && !strcmp(argv[1],"sync");
  int conflicts=0;
  for(int t=0;t<TRIALS;t++){
    for(int i=0;i<NG;i++) owner[i]=-1;
    sem_init(&free_gates,0,NG);
    start_ready=0;
    pthread_t th[2];
    for(long i=0;i<2;i++) pthread_create(&th[i],NULL,worker,(void*)i);
    for(int i=0;i<2;i++) pthread_join(th[i],NULL);
    sem_destroy(&free_gates);
    if(got[0]>=0 && got[0]==got[1]) conflicts++;
  }
  printf("%s synchronisation : %d double(s) allocation(s) sur %d essais\n",
         use_sync?"AVEC":"SANS",conflicts,TRIALS);
  return 0;
}