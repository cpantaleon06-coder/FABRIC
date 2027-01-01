// Pure check on the supplied text. Never reads saved projects or credentials.
export function registerActions(actions) {
  actions.register({
    name:"check_phrase",
    description:"Find an exact, case-sensitive phrase in text provided in this request.",
    effect:"read",
    inputSchema:{type:"object",properties:{text:{type:"string"},phrase:{type:"string"}},required:["text","phrase"],additionalProperties:false},
    execute:async ({text,phrase}) => {
      if (!phrase.trim()) return {ok:false,reason:"Supply a non-empty phrase."};
      const offset=text.indexOf(phrase);
      return {ok:true,found:offset>=0,offset};
    },
  });
}
