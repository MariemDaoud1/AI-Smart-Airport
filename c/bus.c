/* bus.c (É3) : second exemple de synchronisation. 12 transferts veulent un bus,
   il n'y a que 5 bus. Sans sémaphore, on dépasse 5 bus utilisés en même temps
   (impossible dans la réalité). Avec un sémaphore compteur initialisé à 5, jamais.

   ./bin/bus nosync     ./bin/bus sync */
#include <pthread.h>
#include <semaphore.h>
#include <stdio.h>
#include <string.h>
#include <unistd.h>
#define NBUS 5
#define NTRANSFERS 12

static sem_t bus;                                   /* nombre de bus libres */
static pthread_mutex_t cnt_mtx = PTHREAD_MUTEX_INITIALIZER; /* protège le compteur de mesure */
static int in_use=0, max_in_use=0, use_sync;

static void *transfer(void *a){
  long id=(long)a;
  if(use_sync) sem_wait(&bus);                      /* prendre un bus (attend s'il n'y en a plus) */
  pthread_mutex_lock(&cnt_mtx);
  in_use++; if(in_use>max_in_use) max_in_use=in_use;
  pthread_mutex_unlock(&cnt_mtx);

  usleep(20000 + 1000*id);                          /* trajet du bus : environ 20 ms */

  pthread_mutex_lock(&cnt_mtx); in_use--; pthread_mutex_unlock(&cnt_mtx);
  if(use_sync) sem_post(&bus);                      /* rendre le bus */
  return NULL;
}
int main(int argc,char **argv){
  use_sync = argc>1 && !strcmp(argv[1],"sync");
  sem_init(&bus,0,NBUS);
  pthread_t th[NTRANSFERS];
  for(long i=0;i<NTRANSFERS;i++) pthread_create(&th[i],NULL,transfer,(void*)i);
  for(int i=0;i<NTRANSFERS;i++) pthread_join(th[i],NULL);
  sem_destroy(&bus);
  printf("%s synchronisation : %d bus utilisés en même temps au maximum (il en existe %d)\n",
         use_sync?"AVEC":"SANS",max_in_use,NBUS);
  return 0;
}
