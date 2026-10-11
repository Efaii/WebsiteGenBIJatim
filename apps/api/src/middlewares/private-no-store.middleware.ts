import { NextFunction, Request, Response } from "express";

export const setPrivateNoStore = (res: Pick<Response, "setHeader">) => {
  res.setHeader("Cache-Control", "private, no-store");
};

export const privateNoStore = (
  _req: Request,
  res: Response,
  next: NextFunction,
) => {
  setPrivateNoStore(res);
  next();
};
