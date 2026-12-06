/* inject.c (É3) : outil du professeur pour déclencher un événement EN DIRECT.
   Il envoie UN message JSON au nœud A (port 5001) puis s'arrête.

   ./bin/inject delay TU701 25     -> DELAY_EVENT  (nouveau retard total du vol)
   ./bin/inject gate G12 down      -> GATE_EVENT   (porte en panne ; "up" = réparée)
   ./bin/inject queue 150          -> QUEUE_EVENT  (personnes dans la file de sécurité)

   Port : 5001 par défaut, ou variable d'environnement AIRPORT_A_PORT. */
#include "../common/util.h"
#include <sys/socket.h>
#include <netinet/in.h>
#include <arpa/inet.h>

#define DEFAULT_PORT 5001

static void usage(void){
  fprintf(stderr,
    "Utilisation :\n"
    "  ./bin/inject delay <VOL> <minutes>     ex. ./bin/inject delay TU701 25\n"
    "  ./bin/inject gate <PORTE> down|up      ex. ./bin/inject gate G12 down\n"
    "  ./bin/inject queue <personnes>         ex. ./bin/inject queue 150\n"
    "Portes connues : G12 G15 G18. Destination : nœud A, port %d.\n",DEFAULT_PORT);
}
/* vrai si s est un entier positif ou nul (que des chiffres) */
static int is_uint(const char *s){
  if(!s || !*s) return 0;
  for(;*s;s++) if(*s<'0'||*s>'9') return 0;
  return 1;
}
static int known_gate(const char *g){
  return !strcmp(g,"G12") || !strcmp(g,"G15") || !strcmp(g,"G18");
}

int main(int argc,char **argv){
  if(argc<2){ usage(); return 2; }

  int64_t t0=now_ns();                          /* instant de l'événement */
  int ev_id=(int)((t0/1000)%1000000000);        /* numéro d'événement = instant en µs : unique en pratique */
  cJSON *p=NULL,*m=NULL;
  char det[128];

  if(!strcmp(argv[1],"delay") && argc==4 && is_uint(argv[3])){
    m=msg_new(ev_id,"DELAY_EVENT","INJ",t0,&p);
    cJSON_AddStringToObject(p,"flight",argv[2]);
    cJSON_AddNumberToObject(p,"delay_min",atoi(argv[3]));
    snprintf(det,sizeof det,"DELAY_EVENT %s %s",argv[2],argv[3]);
  }
  else if(!strcmp(argv[1],"gate") && argc==4 &&
          (!strcmp(argv[3],"down") || !strcmp(argv[3],"up"))){
    if(!known_gate(argv[2])){ fprintf(stderr,"Porte inconnue : %s\n",argv[2]); usage(); return 2; }
    m=msg_new(ev_id,"GATE_EVENT","INJ",t0,&p);
    cJSON_AddStringToObject(p,"gate",argv[2]);
    cJSON_AddStringToObject(p,"state",argv[3]);
    snprintf(det,sizeof det,"GATE_EVENT %s %s",argv[2],argv[3]);
  }
  else if(!strcmp(argv[1],"queue") && argc==3 && is_uint(argv[2])){
    m=msg_new(ev_id,"QUEUE_EVENT","INJ",t0,&p);
    cJSON_AddNumberToObject(p,"queue_len",atoi(argv[2]));
    snprintf(det,sizeof det,"QUEUE_EVENT %s",argv[2]);
  }
  else { usage(); return 2; }

  int port=DEFAULT_PORT;
  const char *ep=getenv("AIRPORT_A_PORT"); if(ep) port=atoi(ep);

  /* connexion TCP au nœud A */
  int fd=socket(AF_INET,SOCK_STREAM,0);
  struct sockaddr_in a; memset(&a,0,sizeof a);
  a.sin_family=AF_INET; a.sin_port=htons(port);
  inet_pton(AF_INET,"127.0.0.1",&a.sin_addr);
  if(fd<0 || connect(fd,(struct sockaddr*)&a,sizeof a)<0){
    perror("connect");
    fprintf(stderr,"Le nœud A n'écoute pas sur le port %d. Lancez-le d'abord.\n",port);
    cJSON_Delete(m); if(fd>=0) close(fd);
    return 1;
  }
  FILE *f=fdopen(fd,"w");

  char *s=cJSON_PrintUnformatted(m);
  printf("envoyé au nœud A (port %d) : %s\n",port,s);
  free(s);
  log_event("INJ",ev_id,"inject","%s",det);     /* journal AVANT l'envoi : ordre garanti */
  msg_send(f,m);                                /* envoie la ligne et libère m */
  fclose(f);
  return 0;
}
