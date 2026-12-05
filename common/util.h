#ifndef UTIL_H
#define UTIL_H
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdint.h>
#include <time.h>
#include "cJSON.h"

static inline int64_t now_ns(void){
  struct timespec t; clock_gettime(CLOCK_MONOTONIC,&t);
  return (int64_t)t.tv_sec*1000000000LL + t.tv_nsec;
}
static inline void add_ns(struct timespec *t,int64_t ns){
  t->tv_nsec += ns%1000000000LL; t->tv_sec += ns/1000000000LL;
  if(t->tv_nsec>=1000000000L){ t->tv_nsec-=1000000000L; t->tv_sec++; }
}
/* occupe le CPU pendant ms millisecondes (simule un calcul) */
static inline void busy_ms(double ms){
  int64_t end=now_ns()+(int64_t)(ms*1e6);
  while(now_ns()<end){}
}

/* Crée un message JSON avec les champs de base */
static inline cJSON *msg_new(int id,const char *type,const char *origin,int64_t ts_ns,cJSON **payload){
  cJSON *m=cJSON_CreateObject();
  cJSON_AddNumberToObject(m,"id",id);
  cJSON_AddStringToObject(m,"type",type);
  cJSON_AddStringToObject(m,"origin",origin);
  cJSON_AddNumberToObject(m,"ts_ns",(double)ts_ns);
  *payload=cJSON_AddObjectToObject(m,"payload");
  return m;
}
/* Envoie le message sur une ligne, puis le libère */
static inline void msg_send(FILE *f,cJSON *m){
  char *s=cJSON_PrintUnformatted(m);
  fputs(s,f); fputc('\n',f); fflush(f);
  free(s); cJSON_Delete(m);
}
/* Lecture : champs de premier niveau (type, ts_ns) */
static inline const char *mstr(const cJSON *m,const char *k){
  const cJSON *v=cJSON_GetObjectItemCaseSensitive(m,k);
  return cJSON_IsString(v) ? v->valuestring : NULL;
}
static inline int64_t mll(const cJSON *m,const char *k,int64_t def){
  const cJSON *v=cJSON_GetObjectItemCaseSensitive(m,k);
  return cJSON_IsNumber(v) ? (int64_t)v->valuedouble : def;
}
/* Lecture : champs du payload */
static inline double pnum(const cJSON *m,const char *k,double def){
  const cJSON *p=cJSON_GetObjectItemCaseSensitive(m,"payload");
  const cJSON *v=cJSON_GetObjectItemCaseSensitive(p,k);
  return cJSON_IsNumber(v) ? v->valuedouble : def;
}
static inline const char *pstr(const cJSON *m,const char *k){
  const cJSON *p=cJSON_GetObjectItemCaseSensitive(m,"payload");
  const cJSON *v=cJSON_GetObjectItemCaseSensitive(p,k);
  return cJSON_IsString(v) ? v->valuestring : NULL;
}

/* ===== Journal horodaté commun (É3) =====
   Une ligne par étape :  ts_ns|noeud|ev_id|etape|details
   Fichier : results/events.log, ou celui de la variable d'environnement AIRPORT_LOG.
   open(O_APPEND) + un seul write() : plusieurs processus peuvent écrire en même
   temps sans mélanger leurs lignes. */
#include <stdarg.h>
#include <fcntl.h>
#include <unistd.h>

static inline void log_event(const char *node,long ev_id,const char *stage,const char *fmt,...){
  char det[256]="", line[512];
  if(fmt){ va_list ap; va_start(ap,fmt); vsnprintf(det,sizeof det,fmt,ap); va_end(ap); }
  int n=snprintf(line,sizeof line,"%lld|%s|%ld|%s|%s\n",
                 (long long)now_ns(),node,ev_id,stage,det);
  if(n<0) return;
  if(n>=(int)sizeof line){ n=(int)sizeof line-1; line[n-1]='\n'; }
  const char *path=getenv("AIRPORT_LOG"); if(!path) path="results/events.log";
  int fd=open(path,O_WRONLY|O_CREAT|O_APPEND,0644);
  if(fd<0) return;
  ssize_t w=write(fd,line,(size_t)n); (void)w;
  close(fd);
}

#endif
